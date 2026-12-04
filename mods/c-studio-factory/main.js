// The Factory engine. As a pane it is an invisible host holding the lease; opened as a
// dialog it is where the Factory is configured, started and stopped.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { shared, setShared, props, spaces, theme, closeOverlay, openOverlay, exec, readTextFile, home, nextCommand } from "herdr";
import { canLead } from "./lease.js";
import { resolveUrl, createKanzo } from "./kanzo.js";
import { emptyStore, configFor, withConfig, readiness, programsFrom, splitClosed } from "./config.js";

const LEASE = "c-studio-factory.lease";
const STORE = "c-studio-factory";
const SESSIONS = "c-studio-factory.sessions";
const STATUS = "c-studio-factory.status";

const mine = (s) => !s.machine;
const readStore = () => shared(STORE) ?? emptyStore();
const writeStore = (patch) => setShared(STORE, { ...readStore(), ...patch });

async function stopNow() {
  const sessions = shared(SESSIONS) ?? [];
  const closed = await Promise.all(sessions.map(async (s) => {
    if (!s.tab) return true;
    try { return (await exec("herdr-app", ["do", "tab.close", JSON.stringify({ id: s.tab, confirmed: true })])).code === 0; } catch { return false; }
  }));
  const { kept, error } = splitClosed(sessions, closed);
  writeStore({ on: false });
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
    cx.spawn(async () => {
      for (;;) if ((await nextCommand()) === "stop-now") await stopNow();
    });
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
