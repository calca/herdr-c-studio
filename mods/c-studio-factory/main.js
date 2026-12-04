// The Factory engine. As a pane it is an invisible host holding the lease; opened as a
// dialog it is where the Factory is configured, started and stopped.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { shared, setShared, props, spaces, panes, agents, theme, closeOverlay, openOverlay, exec, readTextFile, writeTextFile, home, appHome, nextCommand } from "herdr";
import { canLead } from "./lease.js";
import { resolveUrl, createKanzo } from "./kanzo.js";
import { emptyStore, configFor, withConfig, readiness, programsFrom, splitClosed } from "./config.js";
import { plan } from "./plan.js";
import { ensureWorktree, workerPrompt, argvFor, trustClaude } from "./launch.js";
import { agentMap, escalationComment, tabName, buildSession, parseDo, findTab, buildStatus, worktreeRoot, withoutSession } from "./engine.js";

const LEASE = "c-studio-factory.lease";
const STORE = "c-studio-factory";
const SESSIONS = "c-studio-factory.sessions";
const STATUS = "c-studio-factory.status";

const TICK_MS = 5000;
const doCmd = async (name, args) => parseDo(await exec("herdr-app", ["do", name, JSON.stringify(args)]));
const mine = (s) => !s.machine;
const readStore = () => shared(STORE) ?? emptyStore();
const writeStore = (patch) => setShared(STORE, { ...readStore(), ...patch });

async function closeAll() {
  const sessions = shared(SESSIONS) ?? [];
  const closed = await Promise.all(sessions.map(async (s) => {
    if (!s.tab) return true;
    try { return (await exec("herdr-app", ["do", "tab.close", JSON.stringify({ id: s.tab, confirmed: true })])).code === 0; } catch { return false; }
  }));
  const { kept, error } = splitClosed(sessions, closed);
  setShared(SESSIONS, kept);
  setShared(STATUS, { error });
}

export default class StudioFactory extends View {
  init(_props, cx) {
    this.me = Math.random().toString(36).slice(2);
    this.leading = false;
    if (props()?.overlay) return this.initDialog(cx);
    cx.spawn(async (c) => {
      for (;;) {
        const now = Date.now();
        this.leading = canLead(shared(LEASE), this.me, now);
        if (this.leading) setShared(LEASE, { owner: this.me, at: now });
        await c.sleep(2000);
      }
    });
    this.busy = false;
    cx.spawn(async (c) => {
      for (;;) if ((await nextCommand()) === "stop-now") await this.stopNow(c);
    });
    this.skip = new Set();
    this.lastStatus = null;
    this.hold = null;
    cx.spawn(async (c) => {
      for (;;) {
        if (this.leading) await this.step();
        await c.sleep(TICK_MS);
      }
    });
    cx.spawn(async (c) => {
      let last = null, project = null;
      for (;;) {
        const p = configFor(readStore(), readStore().space).project;
        if (!this.leading || !p) { last = null; await c.sleep(2000); continue; }
        if (p !== project) { project = p; last = null; }
        try {
          const r = await (await this.kanzo()).events(last, p, 25);
          last = r.reset ? null : r.last;
        } catch { await c.sleep(10000); continue; }
        await this.step();
        await c.sleep(200);
      }
    });
  }

  // Turns the factory off, then waits for any step in flight and holds the busy guard,
  // so a start can't add a session after the tabs were closed.
  async stopNow(c) {
    writeStore({ on: false });
    while (this.busy) await c.sleep(100);
    this.busy = true;
    try { await closeAll(); } finally { this.busy = false; }
  }

  async kanzo() {
    this.base ??= resolveUrl(null, () => readTextFile(`${home()}/kanzo/config.toml`));
    return createKanzo({ base: await this.base });
  }

  publish(fields) {
    const sessions = shared(SESSIONS) ?? [];
    const cur = shared(STATUS);
    let error = fields.error;
    // An error written elsewhere (stop now) survives the step in flight and the next one.
    if (cur && JSON.stringify(cur) !== JSON.stringify(this.lastStatus) && cur.error) this.hold = { error: cur.error, left: 2 };
    if (this.hold) {
      error = error ?? this.hold.error;
      if (--this.hold.left <= 0) this.hold = null;
    }
    this.lastStatus = buildStatus({ ...fields, sessions, error });
    setShared(STATUS, this.lastStatus);
  }

  async step() {
    if (this.busy || !this.leading) return;
    this.busy = true;
    let fields = { on: false, cap: configFor(readStore(), readStore().space).cap, tasks: null, error: null };
    try {
      fields = await this.runStep();
    } catch (e) {
      fields.error = String(e?.message ?? e);
    } finally {
      this.busy = false;
    }
    if (this.leading) this.publish(fields);
  }

  async runStep() {
    const store = readStore();
    const c = configFor(store, store.space);
    const ready = readiness(store, spaces().filter(mine).map((x) => x.id), this.programs().map((p) => p.key));
    const on = store.on && ready.ok;
    if (!on) this.skip.clear();
    const out = { on, cap: c.cap, tasks: null, error: store.on && !ready.ok ? ready.why : null };
    if (!ready.ok) return out;
    const kanzo = await this.kanzo();
    try { out.tasks = await kanzo.board(c.project); } catch { out.error = "Kanzo not reachable"; return out; }

    const actions = plan({ on, cap: c.cap, tasks: out.tasks, sessions: shared(SESSIONS) ?? [], agents: agentMap(agents()), skip: this.skip, now: Date.now() });
    for (const a of actions) {
      if (!this.leading) break;
      try {
        if (a.kind === "start") {
          if (!readStore().on) continue;
          const err = await this.startWorker(a.task, store.space, c, kanzo);
          if (err) { this.skip.add(a.task.ref); out.error = `${a.task.ref}: ${err}`; }
        } else if (a.kind === "close") {
          const err = await this.closeTab(a.session);
          if (err) out.error = err;
        } else if (a.kind === "escalate") {
          await kanzo.patch(a.session.id, { status: "review", escalated: true });
          this.dropSession(a.session);
          // The session is already dropped, so a failed comment never leads to closing the tab.
          try { await kanzo.comment(a.session.id, escalationComment(a.reason, a.session)); }
          catch (e) { out.error = `${a.session.ref}: escalated, but the comment failed: ${String(e?.message ?? e)}`; }
        } else if (a.kind === "forget") {
          this.dropSession(a.session);
        }
      } catch (e) {
        out.error = `${a.task?.ref ?? a.session?.ref}: ${String(e?.message ?? e)}`;
      }
    }
    return out;
  }

  dropSession(s) {
    setShared(SESSIONS, withoutSession(shared(SESSIONS) ?? [], s));
  }

  async closeTab(s) {
    if (s.tab) {
      const r = await doCmd("tab.close", { id: s.tab, confirmed: true });
      if (!r.ok) return `${s.ref}: ${r.error}`;
    }
    this.dropSession(s);
    return null;
  }

  // Returns an error text, or null once the worker's tab is open and recorded.
  async startWorker(task, spaceId, c, kanzo) {
    const space = spaces().find((x) => x.id === spaceId);
    let wt;
    try {
      const raw = await readTextFile(`${appHome()}/settings.json`);
      wt = await ensureWorktree({ repo: space.folder, root: worktreeRoot(raw, home()), task, exec });
      if (c.program === "claude") await this.trustFolder(wt.path);
    } catch (e) {
      return String(e?.message ?? e);
    }
    if (!this.leading) return "lost leadership";
    await kanzo.patch(task.id, { status: "doing" });
    const argv = argvFor(c.program, c.models.worker, workerPrompt(task, wt));
    const r = await doCmd("tab.new", { space: spaceId, folder: wt.path, name: tabName(task), argv, focus: false });
    if (!r.ok) {
      await kanzo.patch(task.id, { status: "todo" }).catch(() => {});
      return r.error;
    }
    const tab = r.data.tab ?? findTab(panes(), r.data.terminal);
    setShared(SESSIONS, [...(shared(SESSIONS) ?? []), buildSession(task, wt, { ...r.data, tab }, Date.now())]);
    return null;
  }

  async trustFolder(path) {
    const file = `${home()}/.claude.json`;
    for (let attempt = 0; ; attempt++) {
      const text = await readTextFile(file);
      try {
        await writeTextFile(file, JSON.stringify(trustClaude(text ? JSON.parse(text) : {}, path), null, 2), text);
        return;
      } catch (e) {
        if (attempt >= 1) throw e;
      }
    }
  }

  initDialog(cx) {
    this.projects = null; // null while loading, [] when Kanzo is out of reach
    this.models = {};
    const store = readStore();
    if (!store.space || !spaces().some((s) => s.id === store.space)) {
      const first = spaces().find(mine);
      if (first && !store.on) writeStore({ space: first.id });
    }
    for (const key of ["worker", "reviewer", "lead"]) {
      const input = InputState.new({ placeholder: key === "worker" ? "Worker model (optional)" : `${key[0].toUpperCase()}${key.slice(1)} model (optional)` });
      input.on("change", (_e, c) => this.setConfig({ models: { [key]: input.value() } }, c, false));
      this.models[key] = { input, for: null };
    }
    cx.spawn(async (c) => {
      try {
        const base = await resolveUrl(null, () => readTextFile(`${home()}/kanzo/config.toml`));
        this.projects = await createKanzo({ base }).projects();
      } catch { this.projects = []; }
      c.notify();
    });
  }

  setConfig(patch, cx, redraw = true) {
    const space = readStore().space;
    if (!space) return;
    setShared(STORE, withConfig(readStore(), space, patch));
    if (redraw) cx.notify();
  }

  pickSpace(id, cx) {
    writeStore({ space: id });
    cx.notify();
  }

  start(cx) {
    const s = readStore();
    if (!readiness(s, spaces().filter(mine).map((x) => x.id), this.programs().map((p) => p.key)).ok) return;
    writeStore({ on: true });
    cx.notify();
  }

  programs() {
    const known = shared("new-menu.agents") ?? {};
    return programsFrom(known[""] ?? []);
  }

  close() {
    closeOverlay(props().overlay);
  }

  askStopNow() {
    const n = (shared(SESSIONS) ?? []).length;
    openOverlay({
      mod: "confirm", kind: "dialog", width: 400, height: 190,
      props: {
        title: "Stop the factory now?",
        detail: n ? `This closes ${n} factory tab${n === 1 ? "" : "s"}, including work in progress.` : "No factory tabs are open; the factory just turns off.",
        command: { name: "c-studio-factory.stop-now" },
      },
    });
  }

  render(cx) {
    if (!props()?.overlay) return div();
    const t = theme();
    const store = readStore();
    const list = spaces().filter(mine);
    const space = store.space && list.some((s) => s.id === store.space) ? store.space : null;
    const c = configFor(store, space);
    const programs = this.programs();
    const ready = readiness(store, list.map((s) => s.id), programs.map((p) => p.key));
    const sessions = shared(SESSIONS) ?? [];

    // Each space shows its own remembered model names.
    for (const [key, m] of Object.entries(this.models)) {
      if (m.for !== space) { m.input.set_value(c.models[key] ?? ""); m.for = space; }
    }

    const chip = (id, label, on, action) => div().id(id).h(26).px(10).flex().items_center().rounded(7).cursor_pointer()
      .text_size(12.5).bg(on ? t.accent : t.foreground + "0d").text_color(on ? t.accent_foreground : t.foreground)
      .hover((s) => s.opacity(0.85)).on_click(action).child(label);
    const row = (label, ...kids) => v_flex().gap(5)
      .child(div().text_size(11.5).font_medium().text_color(t.muted).child(label))
      .child(h_flex().gap(6).flex_wrap().items_center().children(kids));
    const button = (id, label, primary, action, off) => div().id(id).h(30).px(14).flex().items_center().rounded(8)
      .text_size(13).font_medium().bg(primary ? t.accent : t.raised).text_color(primary ? t.accent_foreground : t.foreground)
      .when(off, (d) => d.opacity(0.4)).when(!off, (d) => d.cursor_pointer().hover((s) => s.opacity(0.85)).on_click(action))
      .child(label);
    const none = (text) => div().text_size(12.5).text_color(t.dim).child(text);

    return v_flex().id("c-studio-factory").size_full().p(20).gap(12).bg(t.popover.slice(0, 7) + "eb")
      .on_key_down((e, kcx) => { if (e.key === "escape") { this.close(); kcx.stop_propagation(); } })
      .child(h_flex().items_center().gap(8)
        .child(div().text_size(15).font_semibold().text_color(t.foreground).child("Factory"))
        .child(div().text_size(12).text_color(store.on ? t.accent : t.dim).child(store.on ? "Running" : "Off")))
      .child(v_flex().id("factory-form").flex_1().min_h(0).overflow_y_scroll().gap(12)
        .child(row("Space", ...(list.length ? list.map((s) => chip(`sp-${s.id}`, s.name, s.id === space, () => !store.on && this.pickSpace(s.id, cx))) : [none("No spaces on this machine")])))
        .child(row("Kanzo project", ...(this.projects === null ? [none("Loading…")]
          : this.projects.length ? this.projects.map((p) => chip(`pr-${p.id}`, p.name, p.id === c.project, () => space && this.setConfig({ project: p.id }, cx)))
          : [none("Kanzo isn't reachable")])))
        .child(row("Agent program", ...(programs.length ? programs.map((p) => chip(`pg-${p.key}`, p.name, p.key === c.program, () => space && this.setConfig({ program: p.key }, cx)))
          : [none("Neither copilot nor claude is installed")])))
        .child(row("Agents at once",
          chip("cap-down", "−", false, () => space && c.cap > 1 && this.setConfig({ cap: c.cap - 1 }, cx)),
          div().w(24).flex().justify_center().text_size(13).text_color(t.foreground).child(String(c.cap)),
          chip("cap-up", "+", false, () => space && c.cap < 6 && this.setConfig({ cap: c.cap + 1 }, cx))))
        .child(v_flex().gap(5)
          .child(div().text_size(11.5).font_medium().text_color(t.muted).child("Models"))
          .children(Object.entries(this.models).map(([key, m]) => Input.new(m.input).w_full().text_size(12.5)))))
      .when(!!shared(STATUS)?.error, (el) => el.child(div().text_size(12).text_color(t.accent).child(shared(STATUS).error)))
      .when(!ready.ok, (el) => el.child(div().text_size(12).text_color(t.dim).child(ready.why)))
      .child(h_flex().gap(8).items_center().justify_end()
        .child(button("stop-now", "Stop now…", false, () => this.askStopNow(), !store.on && !sessions.length))
        .child(store.on ? button("stop", "Stop factory", false, () => { writeStore({ on: false }); cx.notify(); })
          : button("start", "Start factory", true, () => this.start(cx), !ready.ok)));
  }
}
