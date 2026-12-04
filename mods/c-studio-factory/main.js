// The Factory engine. As a pane it is an invisible host holding the lease; opened as a
// dialog it is the Factory's settings (Mission Control is where it is watched).
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Popup } from "gpui-base";
import { shared, setShared, props, spaces, panes, agents, theme, closeOverlay, openOverlay, exec, readTextFile, writeTextFile, home, appHome, nextCommand } from "herdr";
import { canLead } from "./lease.js";
import { resolveUrl, createKanzo } from "./kanzo.js";
import { emptyStore, configFor, withConfig, readiness, programsFrom, detectPrograms } from "./config.js";
import { plan } from "./plan.js";
import { ensureWorktree, workerPrompt, argvFor, trustClaude } from "./launch.js";
import { agentMap, escalationComment, tabName, buildSession, parseDo, findTab, buildStatus, worktreeRoot, withoutSession, graceSessions, restorable } from "./engine.js";

const LEASE = "c-studio-factory.lease";
const STORE = "c-studio-factory";
const SESSIONS = "c-studio-factory.sessions";
const STATUS = "c-studio-factory.status";
const WATCHING = "c-studio-mc.watching";
const WATCH_MS = 12000;

const TICK_MS = 5000;
const doCmd = async (name, args) => parseDo(await exec("herdr-app", ["do", name, JSON.stringify(args)]));
const mine = (s) => !s.machine;
const readStore = () => shared(STORE) ?? emptyStore();
const writeStore = (patch) => setShared(STORE, { ...readStore(), ...patch });

const stopPending = (store) => Boolean(store.stopNow) && store.stopNow !== store.stopDone;

export default class StudioFactory extends View {
  init(_props, cx) {
    this.me = Math.random().toString(36).slice(2);
    this.leading = false;
    if (props()?.overlay) return this.initDialog(cx);
    this.leaderSince = null;
    cx.spawn(async (c) => {
      for (;;) {
        this.lead(Date.now());
        await c.sleep(2000);
      }
    });
    this.busy = false;
    cx.spawn(async (c) => {
      // Any instance records the request; the leader closes the tabs under its busy guard.
      for (;;) if ((await nextCommand()) === "stop-now") writeStore({ on: false, stopNow: Date.now() });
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

  // Only an engine with work (factory on, sessions, a stop request, Mission Control's Factory view
  // on screen) holds the lease, so an idle factory writes nothing.
  lead(now) {
    const store = readStore();
    const watched = Boolean(store.space) && now - (shared(WATCHING) ?? 0) < WATCH_MS;
    const wanted = store.on || watched || (shared(SESSIONS) ?? []).length > 0 || stopPending(store);
    if (!wanted) {
      this.leading = false;
      this.leaderSince = null;
      const cur = shared(STATUS);
      const off = buildStatus({ on: false, sessions: [], cap: configFor(store, store.space).cap, tasks: null, error: null });
      if (cur && JSON.stringify(cur) !== JSON.stringify(off)) setShared(STATUS, off);
      return;
    }
    const was = this.leading;
    this.leading = canLead(shared(LEASE), this.me, now);
    if (this.leading) {
      setShared(LEASE, { owner: this.me, at: now });
      if (!was) this.leaderSince = now;
    } else {
      this.leaderSince = null;
    }
  }

  // Stop now: close every session's tab and put its task back to todo. The work stays on its
  // branch and worktree, which the next start reuses.
  async handleStop() {
    const store = readStore();
    if (!stopPending(store)) return null;
    const sessions = shared(SESSIONS) ?? [];
    let error = null;
    if (sessions.length) {
      const project = configFor(store, store.space).project;
      let tasks = null;
      let kanzo = null;
      try { kanzo = await this.kanzo(); tasks = project ? await kanzo.board(project) : []; } catch { /* retried next step */ }
      if (tasks === null) return "Kanzo not reachable; stop now will retry";
      const doing = new Set(restorable(sessions, tasks).map((s) => s.ref));
      for (const s of sessions) {
        const err = await this.closeTab(s, false);
        if (err) { error = err; continue; }
        if (doing.has(s.ref)) {
          try { await kanzo.patch(s.id, { status: "todo" }); } catch (e) { error = `${s.ref}: ${String(e?.message ?? e)}`; continue; }
        }
        this.dropSession(s);
      }
      if (error) return error;
    }
    writeStore({ stopDone: store.stopNow });
    return null;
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
    if (JSON.stringify(this.lastStatus) !== JSON.stringify(cur)) setShared(STATUS, this.lastStatus);
  }

  async step() {
    if (this.busy || !this.leading) return;
    this.busy = true;
    let fields = { on: false, cap: configFor(readStore(), readStore().space).cap, tasks: null, error: null };
    try {
      const stopError = await this.handleStop();
      if (stopError) this.hold = { error: stopError, left: 3 };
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
    const ready = readiness(store, spaces().filter(mine).map((x) => x.id), (await this.programsNow()).map((p) => p.key));
    const on = store.on && ready.ok;
    if (!on) this.skip.clear();
    const out = { on, cap: c.cap, tasks: null, error: store.on && !ready.ok ? ready.why : null };
    // Not ready blocks only new starts; sessions are still watched while the project is known.
    if (!c.project) return out;
    const kanzo = await this.kanzo();
    try { out.tasks = await kanzo.board(c.project); } catch { out.error = "Kanzo not reachable"; return out; }

    const sessions = graceSessions(shared(SESSIONS) ?? [], this.leaderSince);
    // Task 4 wires round/stuck counts from shared state and executes the new action kinds
    // (reviewer/lead starts, tag, ask, route, escalate-goal, escalate-task, too-many).
    const actions = plan({ on, cap: c.cap, tasks: out.tasks, sessions, agents: agentMap(agents()), skip: this.skip, now: Date.now(), counts: {} });
    for (const a of actions) {
      if (!this.leading) break;
      try {
        if (a.kind === "start" && a.role === "worker" && !a.resume) {
          // Reviewer and lead starts (and tag/ask/route/escalate-goal/escalate-task/too-many)
          // are executed starting Task 4; only plain worker starts run today.
          if (!readStore().on) continue;
          const err = await this.startWorker(a.task, store.space, c, kanzo);
          if (err) { this.skip.add(a.task.ref); out.error = `${a.task.ref}: ${err}`; }
        } else if (a.kind === "close") {
          const err = await this.closeTab(a.session);
          if (err) out.error = err;
        } else if (a.kind === "escalate") {
          // One MCP call sets status, flag and comment; the session is kept if it fails.
          await kanzo.escalate(a.session.ref, escalationComment(a.reason, a.session));
          this.dropSession(a.session);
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

  async closeTab(s, drop = true) {
    if (s.tab) {
      const r = await doCmd("tab.close", { id: s.tab, confirmed: true });
      if (!r.ok) return `${s.ref}: ${r.error}`;
    }
    if (drop) this.dropSession(s);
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
    if (!readStore().on) return null;
    await kanzo.patch(task.id, { status: "doing" });
    const putBack = () => kanzo.patch(task.id, { status: "todo" }).catch(() => {});
    // Stop now writes on:false first, so a start that began earlier backs out here.
    if (!readStore().on) { await putBack(); return null; }
    const argv = argvFor(c.program, "worker", c.models.worker, workerPrompt(task, wt));
    const r = await doCmd("tab.new", { space: spaceId, folder: wt.path, name: tabName(task, "worker"), argv, focus: false });
    if (!r.ok) {
      await putBack();
      return r.error;
    }
    const tab = r.data.tab ?? findTab(panes(), r.data.terminal);
    if (!readStore().on) {
      if (tab) await doCmd("tab.close", { id: tab, confirmed: true });
      await putBack();
      return null;
    }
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
    this.menu = null; // the open popup menu: "space" or "project"
    this.modelsOpen = false;
    this.models = {};
    const store = readStore();
    if (!store.space || !spaces().some((s) => s.id === store.space)) {
      const first = spaces().find(mine);
      if (first && !store.on) writeStore({ space: first.id });
    }
    for (const key of ["worker", "reviewer", "lead"]) {
      const input = InputState.new({ placeholder: "Default" });
      input.on("change", (_e, c) => this.setConfig({ models: { [key]: input.value() } }, c, false));
      this.models[key] = { input, for: null };
    }
    this.programsNow().then(() => cx.notify());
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

  // The launcher's cached list when this machine has one, else a detection cached in this instance.
  programs() {
    const cached = (shared("new-menu.agents") ?? {})[""];
    return cached ? programsFrom(cached) : this.detected ?? [];
  }

  async programsNow() {
    if (!(shared("new-menu.agents") ?? {})[""]) this.detected ??= await (this.detecting ??= detectPrograms(exec));
    return this.programs();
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
    const fg = t.foreground;
    const store = readStore();
    const list = spaces().filter(mine);
    const space = store.space && list.some((s) => s.id === store.space) ? store.space : null;
    const c = configFor(store, space);
    const programs = this.programs();
    const ready = readiness(store, list.map((s) => s.id), programs.map((p) => p.key));
    const sessions = shared(SESSIONS) ?? [];
    const locked = Boolean(store.on);
    const line = fg + "12";

    // Each space shows its own remembered model names.
    for (const [key, m] of Object.entries(this.models)) {
      if (m.for !== space) { m.input.set_value(c.models[key] ?? ""); m.for = space; }
    }

    // System Settings: one grouped list, label on the left, the control on the right.
    const row = (id, label, control, last) => h_flex().id(id).h(42).px(14).gap(12).items_center()
      .when(!last, (d) => d.border_b(1).border_color(line))
      .child(div().flex_1().text_size(13).text_color(fg).child(label))
      .child(control);
    const group = (id, ...rows) => v_flex().id(id).rounded(10).bg(fg + "0a").border(1).border_color(line).children(rows)
      .when(locked, (d) => d.opacity(0.5));
    const quiet = (text) => div().text_size(12.5).text_color(t.dim).child(text);

    // A pop-up button: the value and a chevron; the list opens under it.
    const menu = (id, value, options, pick) => {
      const open = this.menu === id && !locked;
      const trigger = h_flex().id(`${id}-btn`).h(26).pl(10).pr(7).gap(6).items_center().rounded(7).cursor_pointer()
        .bg(open ? fg + "1f" : fg + "12").hover((h) => h.bg(fg + "1f"))
        .when(!locked, (d) => d.on_click((_e, c2) => { this.menu = open ? null : id; c2.notify(); }))
        .child(div().max_w(200).truncate().text_size(12.5).text_color(value ? fg : t.dim).child(value ?? "Choose…"))
        .child(svg("mods/workspace-chrome/chevron-down.svg").size(12).flex_none().text_color(t.muted));
      return Popup.new(`${id}-pop`, trigger).anchor("top_right")
        .when(open, (el) => el.content(v_flex().id(`${id}-list`).min_w(200).max_h(220).overflow_y_scroll().p(5).rounded(9)
          .bg(t.popover.slice(0, 7)).border(1).border_color(fg + "1a").shadow_lg()
          .children(options.map((o) => h_flex().id(`${id}-${o.id}`).h(28).px(9).gap(8).items_center().rounded(6).cursor_pointer()
            .hover((h) => h.bg(t.accent).text_color(t.accent_foreground)).text_color(fg).text_size(12.5)
            .on_click((_e, c2) => { this.menu = null; pick(o.id, c2); })
            .child(div().w(12).flex_none().child(o.on ? svg("mods/workspace-chrome/check.svg").size(12) : div()))
            .child(div().flex_1().truncate().child(o.name))))));
    };

    // A segmented control (one choice of a few).
    const segments = (id, options, pick) => h_flex().id(id).h(26).p(2).gap(2).rounded(7).bg(fg + "12")
      .children(options.map((o) => div().id(`${id}-${o.id}`).h_full().px(12).flex().items_center().rounded(5).text_size(12.5)
        .when(o.on, (d) => d.bg(t.raised).font_medium().text_color(fg).shadow_sm())
        .when(!o.on, (d) => d.text_color(t.muted))
        .when(!locked && !o.on, (d) => d.cursor_pointer().hover((h) => h.text_color(fg)).on_click((_e, c2) => pick(o.id, c2)))
        .child(o.name)));

    // A stepper: − n +.
    const stepBtn = (id, icon, ok, action) => div().id(id).w(26).h_full().flex().items_center().justify_center()
      .text_color(ok ? fg : t.dim).when(ok && !locked, (d) => d.cursor_pointer().hover((h) => h.bg(fg + "14")).on_click(action))
      .child(svg(`mods/workspace-chrome/${icon}.svg`).size(12));
    const stepper = h_flex().id("cap").h(26).rounded(7).bg(fg + "12").overflow_hidden().items_center()
      .child(stepBtn("cap-down", "minus", c.cap > 1, () => space && this.setConfig({ cap: c.cap - 1 }, cx)))
      .child(div().w(26).flex().justify_center().text_size(12.5).font_medium().text_color(fg).child(String(c.cap)))
      .child(stepBtn("cap-up", "plus", c.cap < 6, () => space && this.setConfig({ cap: c.cap + 1 }, cx)));

    const sw = div().id("factory-switch").w(34).h(20).p(2).flex_none().flex().items_center().rounded(10)
      .bg(store.on ? t.accent : fg + "26").when(store.on, (d) => d.justify_end())
      .when(store.on || ready.ok, (d) => d.cursor_pointer().on_click(() => (store.on ? (writeStore({ on: false }), cx.notify()) : this.start(cx))))
      .when(!store.on && !ready.ok, (d) => d.opacity(0.5))
      .child(div().size(16).rounded(8).bg("#ffffff").shadow_sm());

    const button = (id, label, primary, action) => div().id(id).h(28).px(14).flex().items_center().rounded(7).cursor_pointer()
      .text_size(13).font_medium().bg(primary ? t.accent : t.raised).text_color(primary ? t.accent_foreground : fg)
      .hover((s) => s.opacity(0.85)).on_click(action).child(label);

    const projectName = (this.projects ?? []).find((p) => p.id === c.project)?.name ?? c.project;
    const projectControl = this.projects === null ? quiet("Loading…")
      : this.projects.length ? menu("project", projectName, this.projects.map((p) => ({ ...p, on: p.id === c.project })), (id, c2) => space && this.setConfig({ project: id }, c2))
      : quiet("Kanzo isn't reachable");
    const spaceControl = list.length ? menu("space", list.find((s) => s.id === space)?.name ?? null, list.map((s) => ({ id: s.id, name: s.name, on: s.id === space })), (id, c2) => this.pickSpace(id, c2))
      : quiet("No spaces on this machine");
    const programControl = programs.length ? segments("program", programs.map((p) => ({ id: p.key, name: p.name, on: p.key === c.program })), (id, c2) => space && this.setConfig({ program: id }, c2))
      : quiet("Install copilot or claude");

    const error = shared(STATUS)?.error ?? null;
    const note = error ? div().flex_1().min_w(0).text_size(12).text_color(t.blocked).child(error)
      : !store.on && !ready.ok ? div().flex_1().min_w(0).text_size(12).text_color(t.muted).child(ready.why)
      : locked ? div().flex_1().min_w(0).text_size(12).text_color(t.muted).child("Turn the factory off to change its settings.")
      : div().flex_1();

    return v_flex().id("c-studio-factory").size_full().p(20).gap(14).bg(t.popover.slice(0, 7) + "eb")
      .on_key_down((e, kcx) => {
        if (e.key !== "escape" && e.key !== "enter") return;
        if (e.key === "escape" && this.menu) { this.menu = null; kcx.notify(); } else this.close();
        kcx.stop_propagation();
      })
      .child(h_flex().gap(12).items_start()
        .child(v_flex().flex_1().min_w(0).gap(3)
          .child(div().text_size(15).font_semibold().text_color(fg).child("Factory"))
          .child(div().w_full().text_size(12.5).text_color(t.muted).child("Agents take the project's tasks, each in its own worktree.")))
        .child(div().flex_none().pt(2).child(sw)))
      .child(v_flex().id("factory-form").flex_1().min_h(0).overflow_y_scroll().gap(14)
        .child(group("g-main",
          row("r-space", "Space", spaceControl),
          row("r-project", "Kanzo project", projectControl),
          row("r-program", "Agent program", programControl),
          row("r-cap", "Agents at once", stepper, true)))
        .child(v_flex().gap(6)
          .child(h_flex().id("models-toggle").gap(5).items_center().cursor_pointer()
            .on_click(() => { this.modelsOpen = !this.modelsOpen; cx.notify(); })
            .child(svg(`mods/workspace-chrome/chevron-${this.modelsOpen ? "down" : "right"}.svg`).size(11).text_color(t.muted))
            .child(div().text_size(12).font_medium().text_color(t.muted).child("Models")))
          .when(this.modelsOpen, (el) => el.child(group("g-models",
            ...Object.entries(this.models).map(([key, m], i, all) => row(`r-m-${key}`, key[0].toUpperCase() + key.slice(1),
              div().w(190).child(Input.new(m.input).w_full().text_size(12.5)), i === all.length - 1)))))))
      .child(h_flex().gap(10).items_center()
        .child(note)
        .when(sessions.length > 0, (el) => el.child(div().id("stop-now").h(28).px(10).flex().items_center().rounded(7).cursor_pointer()
          .text_size(13).text_color(t.blocked).hover((h) => h.bg(t.blocked + "1a")).on_click(() => this.askStopNow()).child("Stop now…")))
        .child(button("done", "Done", true, () => this.close())));
  }
}
