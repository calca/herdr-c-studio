// Mission Control: every agent as a card, grouped by what it needs from you.
// It is a layout of its own (layouts/c-studio-mc.json), so the dock and the
// terminals step aside and the window glass shows behind the cards.
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, agents, panes, run, theme, shared, setShared, window, layoutOptions, settings, hc, openOverlay, nextCommand } from "herdr";
import { parsePrompt, keysFor } from "./prompt.js";

const SCOPE = "c-studio-mc.space";
// The Factory (mods/c-studio-factory) runs its workers as agents; Mission Control is where it is watched.
const FACTORY = "c-studio-factory";
const FACTORY_SESSIONS = "c-studio-factory.sessions";
const FACTORY_STATUS = "c-studio-factory.status";
const VIEW = "c-studio-mc.view";
// While the Factory view is on screen the factory keeps its board fresh, even when it is off.
const WATCHING = "c-studio-mc.watching";
const OUT = 180;
// Settings › Look › Transparency (c-studio's option; read from settings.json outside that layout).
const LEVEL = { high: ["canvas", "studio-glass"], medium: ["canvas-medium", "glass-medium"], low: ["canvas-low", "glass-low"], off: ["chrome", "surface"] };
function level(t) {
  const v = layoutOptions().transparency ?? settings()?.layouts?.["c-studio"]?.transparency ?? "medium";
  const [canvas, glass] = LEVEL[v] ?? LEVEL.medium;
  return { canvas: t[canvas] ?? t.canvas, glass: t[glass] ?? t.canvas.slice(0, 7) + "5a" };
}

const COLUMNS = [
  ["blocked", "Needs you"],
  ["working", "Working"],
  ["done", "Done"],
];

// As kit.js glass(): the dock's frosted fill.
function glass(t, cover = 0.65) {
  const under = parseInt(t.canvas.slice(7, 9) || "ff", 16) / 255;
  const a = under >= 1 ? 0 : Math.max(0, 1 - (1 - cover) / (1 - under));
  const hex = (x) => Math.round(x * 255).toString(16).padStart(2, "0");
  // A near-solid canvas (light theme) leaves nothing to add: lift controls with a light pill instead.
  if (a < 0.05) return (t.popover ?? "#ffffff").slice(0, 7) + hex(cover - 0.05);
  return t.canvas.slice(0, 7) + hex(a);
}

// The icon already says which agent it is.
const title = (a) => (a.pane_name || a.title || a.tab_name).replace(/\s+[-–—]\s+(GitHub Copilot|Claude Code|Codex|Gemini)$/i, "");

// As kit.js programIcon(): SVGs are drawn in one color, as in the Spaces dock; only pictures keep theirs.
function icon(p, size, color) {
  if (!p?.icon) return div().w(size).h(size).flex_none();
  return p.tint || /\.svg$/i.test(p.icon) ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

// How long an agent has been in its state ("since": when its reported state last changed).
function ago(ms) {
  if (!ms) return "";
  const m = Math.max(0, Math.floor((Date.now() - ms) / 60000));
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

export default class MissionControl extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    cx.timer.after(40, () => this.handle.focus());
    this.at = 0;
    this.shown = false;
    this.leaving = false;
    this.idleOpen = true;
    cx.timer.after(30, (c) => { if (!this.leaving) { this.shown = true; c.notify(); } });
    cx.timer.every(20000, (c) => c.notify());
    this.prompts = new Map();
    cx.timer.after(60, (c) => this.readPrompts(c));
    cx.timer.every(1000, (c) => this.readPrompts(c));
    // Cards that just arrived in a group render once transparent, then fade in.
    this.seen = null;
    this.fresh = new Set();
    cx.timer.every(40, (c) => { if (this.fresh.size) { this.fresh.clear(); c.notify(); } });
    const watch = () => { if (shared(VIEW) === "factory" && !this.leaving) setShared(WATCHING, Date.now()); };
    watch();
    cx.timer.every(5000, watch);
    // c-studio-mc.factory / c-studio-mc.agents pick the view (for keys and scripts).
    cx.spawn(async (c) => {
      for (;;) {
        const cmd = await nextCommand();
        if (cmd === "factory" || cmd === "agents") { setShared(VIEW, cmd); watch(); c.notify(); }
      }
    });
  }

  // The question on screen of each agent that needs you (its menu may draw a moment after the state).
  readPrompts(c) {
    const blocked = new Map(agents().filter((a) => a.status === "blocked").map((a) => [a.address, a]));
    for (const k of this.prompts.keys()) if (!blocked.has(k)) this.prompts.delete(k);
    for (const [address, a] of blocked) {
      const had = this.prompts.get(address);
      if (had && had.since === a.since && (had.reading || had.prompt || had.sent != null || had.tries >= 5)) continue;
      const tries = had?.since === a.since ? had.tries + 1 : 1;
      this.prompts.set(address, { since: a.since, prompt: null, tries, reading: true });
      hc(["read", address, "--json"]).then((r) => {
        let prompt = null;
        try { prompt = parsePrompt(JSON.parse(r.stdout).text); } catch {}
        const now = this.prompts.get(address);
        if (now?.since === a.since) { this.prompts.set(address, { ...now, prompt, reading: false }); c.notify(); }
      }).catch(() => {});
    }
  }

  promptOf(a) {
    const e = a?.status === "blocked" ? this.prompts.get(a.address) : null;
    return e?.sent == null ? e?.prompt ?? null : null;
  }

  // Picks an option in the agent's menu without leaving Mission Control.
  answer(a, i, cx) {
    const e = this.prompts.get(a.address), p = this.promptOf(a);
    if (!p || i < 0 || i >= p.options.length) return;
    hc(["keys", a.address, ...keysFor(p, i)]).catch(() => {});
    this.prompts.set(a.address, { ...e, sent: i });
    cx.notify();
  }

  // Let the content fade before switching layouts.
  close(cx) {
    if (this.leaving) return;
    this.leaving = true;
    this.shown = false;
    const back = () => {
      if (shared("dock.pinned") === true) setShared("c-studio.mc-return", Date.now());
      run("layout.switch", { name: "c-studio" });
    };
    if (!cx) return back();
    cx.notify();
    cx.timer.after(OUT, back);
  }

  go(a, cx) {
    if (!a) return;
    run("space.select", { id: a.space });
    run("tab.select", { id: a.tab });
    this.close(cx);
  }

  render() {
    const stop = (_e, cx) => cx.stop_propagation();
    const fade = { duration: this.leaving ? OUT : 260, easing: "ease-out" };
    const t = theme();
    const scope = shared(SCOPE) ?? null;
    const all = spaces().filter((s) => s.name !== "~" || agents().some((a) => a.space === s.id));
    const list = agents().filter((a) => !scope || a.space === scope).sort((a, b) => b.seq - a.seq);
    const of = (st) => list.filter((a) => a.status === st);
    const cols = COLUMNS.map(([st]) => of(st));
    const idle = of("idle");
    const ordered = [...cols.flat(), ...(this.idleOpen ? idle : [])];
    this.at = Math.max(0, Math.min(this.at, ordered.length - 1));
    const sel = ordered[this.at];
    const fg = t.foreground;
    const byPane = new Map(panes().map((p) => [p.pane, p]));
    const store = shared(FACTORY) ?? {};
    const fs = shared(FACTORY_STATUS);
    const project = store.spaces?.[store.space]?.project ?? null;
    const view = shared(VIEW) === "factory" ? "factory" : "agents";
    const jobs = new Map((shared(FACTORY_SESSIONS) ?? []).map((x) => [x.terminal, x]));
    const job = (a) => jobs.get(a.address) ?? null;
    const w = window();
    // Full window: clear the traffic lights.
    const lights = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen ? 96 : 22;
    const where = (a) => {
      const p = byPane.get(a.pane);
      const repo = p?.cwd ? p.cwd.replace(/\/+$/, "").split("/").pop() || "/" : null;
      return repo ? (p.branch ? `${repo} · ${p.branch}` : repo) : `tab ${a.tab_index + 1}`;
    };
    const mark = (st, size) => st === "working"
      ? svg("mods/workspace-chrome/spinner.svg").size(size + 4).flex_none().text_color(t.working).spin(1200)
      : div().size(size).rounded(size / 2).flex_none().bg(t[st] ?? t.dim);

    // Note which cards changed group since the last frame, so they can fade in.
    const seen = new Map(list.map((a) => [a.pane, a.status]));
    if (this.seen) for (const [k, st] of seen) if (this.seen.get(k) !== st) this.fresh.add(k);
    this.seen = seen;
    const soft = { duration: 180, easing: "ease-out" };

    const card = (a) => {
      const on = a === sel;
      const name = title(a);
      // Grey at rest, bright when selected; the bar on the left tells the status.
      const p = this.promptOf(a), sent = this.prompts.get(a.address)?.sent;
      // Fixed rows, so the options can slide open instead of popping in.
      const extra = p ? 20 + p.options.length * 32 + 12 : sent != null ? 30 : 0;
      return v_flex().id(`mc-${a.pane}`).relative().w(300).flex_none().rounded(12).overflow_hidden().cursor_pointer()
        .bg("#00000018").border(1).border_color(fg + "14")
        .opacity(this.fresh.has(a.pane) ? 0 : 1).transition("opacity", { duration: 260, easing: "ease-out" })
        .hover((s) => s.bg(fg + "14"))
        .on_mouse_down("left", stop).on_click((_e, cx) => this.go(a, cx))
        .child(div().id(`mc-sel-${a.pane}`).absolute().inset_0().bg(fg + "0d").opacity(on ? 1 : 0).transition("opacity", soft))
        .child(h_flex().h(68).flex_none().pr(12).gap(12)
        .child(div().ml(8).w(3).h(40).rounded(2).flex_none().bg(t[a.status] ?? t.dim))
        .child(v_flex().flex_1().min_w(0).gap(6)
          .child(h_flex().gap(9).items_center()
            .child(icon(a.program, 17, on ? fg : t.muted))
            .child(div().flex_1().truncate().text_size(14).font_medium().when(on, (d) => d.font_semibold()).text_color(on ? fg : t.muted).child(name))
            .when(Boolean(job(a)), (el) => el.child(div().flex_none().h(18).px(6).flex().items_center().rounded(5).bg(fg + "14")
              .text_size(11).font_medium().text_color(on ? fg : t.muted).child(`#${job(a).id}`)))
            .child(div().flex_none().text_size(11.5).text_color(t.dim).child(ago(a.since))))
          .child(h_flex().gap(8).items_center().text_size(11.5).text_color(t.muted)
            .child(div().flex_1().truncate().child(where(a)))
            .child(div().flex_none().text_color(on ? t.muted : t.dim).child(on ? "↩ go" : scope ? "" : a.space_name)))))
        // Its question and options: a click (or 1–9 on the selected card) answers in place.
        .when(a.status === "blocked", (el) => el.child(v_flex().id(`mc-p-${a.pane}`).h(extra).flex_none().overflow_hidden()
          .opacity(extra ? 1 : 0).transition("height", { duration: 220, easing: "ease-out" }).transition("opacity", soft)
          .when(Boolean(p), (el) => el.child(v_flex().px(12).pb(12).gap(4)
          .child(h_flex().h(20).items_center().child(div().truncate().text_size(12).text_color(t.muted).child(p.question)))
          .children(p.options.map((o, i) => h_flex().id(`mc-o-${a.pane}-${i}`).h(28).px(10).gap(8).items_center().rounded(8)
            .text_size(12.5).text_color(fg).border(1).border_color(i === p.selected ? fg + "33" : fg + "14").bg(i === p.selected ? fg + "14" : "#00000000").hover((s) => s.bg(fg + "1f"))
            .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); this.answer(a, i, cx); })
            .child(div().flex_none().text_color(t.dim).child(String(i + 1)))
            .child(div().flex_1().truncate().child(o))))))
          .when(sent != null, (el) => el.child(h_flex().h(30).px(14).pb(8).items_center().text_size(12).text_color(t.dim).child("Answer sent")))));
    };

    const section = ([st, label], i) => {
      const mine = i < cols.length ? cols[i] : idle;
      if (!mine.length) return null;
      const folded = st === "idle" && !this.idleOpen;
      return v_flex().gap(10)
        .child(h_flex().id(`mc-h-${st}`).gap(8).items_center()
          .when(st === "idle", (el) => el.cursor_pointer().on_mouse_down("left", stop)
            .on_click((_e, cx) => { this.idleOpen = !this.idleOpen; cx.notify(); }))
          .child(mark(st, 8))
          .child(div().text_size(12).font_semibold().text_color(st === "idle" ? t.muted : fg).child(label.toUpperCase()))
          .child(div().text_size(12).font_semibold().text_color(st === "idle" ? t.dim : t[st]).child(String(mine.length)))
          .when(st === "idle", (el) => el.child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(12).flex_none().text_color(t.dim))))
        .when(!folded, (el) => el.child(h_flex().flex_wrap().items_start().gap(12).children(mine.map(card))));
    };

    // The Factory view: the project's tasks as a board, beside the factory's switch and settings.
    const settingsBtn = (id) => div().id(id).size(28).flex_none().rounded(14).flex().items_center().justify_center().cursor_pointer()
      .text_color(t.muted).hover((h) => h.bg(fg + "14").text_color(fg))
      .on_mouse_down("left", stop).on_click(() => openOverlay({ mod: FACTORY, kind: "dialog", width: 460, height: 440 }))
      .tooltip("Factory settings")
      .child(svg("mods/workspace-chrome/settings.svg").size(15));
    const taskCard = (id, q, note, noteColor, onClick, lead) => v_flex().id(id).w_full().flex_none().px(12).py(10).gap(5).rounded(12)
      .bg("#00000018").border(1).border_color(fg + "14")
      .when(Boolean(onClick), (d) => d.cursor_pointer().hover((h) => h.bg(fg + "14")).on_mouse_down("left", stop).on_click((_e, cx) => onClick(cx)))
      .child(h_flex().gap(8).items_center()
        .when(Boolean(lead), (el) => el.child(lead))
        .child(div().flex_1().min_w(0).truncate().text_size(13).font_medium().text_color(fg).child(q.title ?? q.ref))
        .child(div().flex_none().text_size(11.5).font_medium().text_color(t.dim).child(`#${q.id}`)))
      .when(Boolean(note), (el) => el.child(div().truncate().text_size(11.5).text_color(noteColor ?? t.muted).child(note)));
    const column = (key, label, dot, cards, empty) => v_flex().id(`mc-col-${key}`).flex_1().min_w(0).gap(10)
      .child(h_flex().gap(8).items_center()
        .child(dot)
        .child(div().text_size(12).font_semibold().text_color(fg).child(label.toUpperCase()))
        .child(div().text_size(12).font_semibold().text_color(t.muted).child(String(cards.length))))
      .child(v_flex().gap(8).children(cards.length ? cards : [div().text_size(12).text_color(t.dim).child(empty)]));
    const factoryView = () => {
      if (!store.space) {
        return v_flex().flex_1().items_center().justify_center().gap(10)
          .child(div().text_size(15).font_semibold().text_color(fg).child("The factory isn't set up"))
          .child(div().text_size(13).text_color(t.muted).child("Pick a space, a Kanzo project and an agent program."))
          .child(div().id("mc-factory-setup").mt(6).h(30).px(14).flex().items_center().rounded(8).cursor_pointer()
            .text_size(13).font_medium().bg(t.accent).text_color(t.accent_foreground).hover((h) => h.opacity(0.85))
            .on_mouse_down("left", stop).on_click(() => openOverlay({ mod: FACTORY, kind: "dialog", width: 460, height: 440 }))
            .child("Set up…"));
      }
      const on = Boolean(store.on);
      const spaceName = spaces().find((x) => x.id === store.space)?.name;
      const line = !on ? "Off" : `${fs?.running ?? 0} of ${fs?.cap ?? 0} agents`;
      const sw = div().id("mc-factory-switch").w(34).h(20).p(2).flex_none().flex().items_center().rounded(10).cursor_pointer()
        .bg(on ? t.accent : fg + "26").when(on, (d) => d.justify_end())
        .on_mouse_down("left", stop).on_click((_e, cx) => { setShared(FACTORY, { ...store, on: !on }); cx.notify(); })
        .child(div().size(16).rounded(8).bg("#ffffff"));
      const doing = new Map((fs?.doing ?? []).map((q) => [q.ref, q]));
      const agentOf = new Map(agents().map((a) => [a.address, a]));
      const sessions = shared(FACTORY_SESSIONS) ?? [];
      const working = sessions.map((x) => {
        const a = agentOf.get(x.terminal);
        const q = doing.get(x.ref) ?? { ref: x.ref, id: x.id, title: null };
        const st = a?.status ?? "working";
        return taskCard(`mc-w-${x.ref}`, q, `${x.branch}${a ? ` · ${ago(a.since)}` : " · starting"}`, null,
          a ? (cx) => this.go(a, cx) : null, mark(st, 7));
      });
      const ring = (color) => div().size(8).rounded(4).flex_none().border(1.5).border_color(color);
      const waitsOn = (q) => `waits on ${q.waiting.map((w) => `#${w}`).join(", ")}`;
      return v_flex().flex_1().min_h(0)
        .child(h_flex().id("mc-factory").h(48).flex_none().px(20).gap(10).items_center().border_b(1).border_color(fg + "14")
          .child(div().text_size(13).font_semibold().text_color(fg).child(project ?? "No project"))
          .child(div().text_size(12.5).text_color(t.muted).child(spaceName && spaceName !== project ? `${spaceName} · ${line}` : line))
          .when(Boolean(fs?.error), (el) => el.child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.blocked).child(fs.error)))
          .when(!fs?.error, (el) => el.child(div().flex_1()))
          .child(settingsBtn("mc-factory-settings"))
          .child(sw))
        .child(h_flex().id("mc-board").flex_1().min_h(0).overflow_y_scroll().px(20).py(18).gap(16).items_start()
          .child(column("queue", "Queue", ring(t.muted),
            (fs?.queue ?? []).map((q) => taskCard(`mc-q-${q.ref}`, q, q.waiting.length ? waitsOn(q) : "next", q.waiting.length ? t.dim : t.muted)),
            "Nothing to take"))
          .child(column("working", "Working", mark("working", 8), working, "No workers"))
          .child(column("review", "Review", div().size(8).rounded(4).flex_none().bg(t.done ?? t.accent),
            (fs?.reviews ?? []).map((q) => taskCard(`mc-r-${q.ref}`, q, "ready to review", t.muted)), "Nothing to review"))
          .child(column("needs", "Needs you", div().size(8).rounded(4).flex_none().bg(t.blocked),
            (fs?.needs ?? []).map((q) => taskCard(`mc-n-${q.ref}`, q, q.escalated ? "escalated" : "for you", q.escalated ? t.blocked : t.muted)), "All clear")));
    };

    // Space filters: a quiet row at the top of the Agents panel, like the Factory header.
    const chip = (s) => {
      const on = (s?.id ?? null) === scope;
      return h_flex().id(`mc-f-${s?.id ?? "all"}`).h(28).px(12).items_center().rounded(14).flex_none().cursor_pointer().text_size(12.5)
        .text_color(on ? fg : t.muted).when(on, (d) => d.font_medium().bg(fg + "1A"))
        .hover((h) => h.text_color(fg).bg(fg + (on ? "1A" : "0F")))
        .on_mouse_down("left", stop).on_click((_e, cx) => { setShared(SCOPE, s?.id ?? null); this.at = 0; cx.notify(); })
        .child(s ? s.name : "All");
    };
    const filters = () => h_flex().id("mc-filters").h(48).flex_none().px(14).gap(2).items_center().border_b(1).border_color(fg + "14")
      .opacity(this.shown ? 1 : 0).transition("opacity", fade)
      .child(chip(null)).children(all.map(chip));

    return v_flex().id("c-studio-mc").track_focus(this.handle).size_full().bg(level(t).canvas)
      .on_key_down((e, cx) => {
        const k = e.key, n = Math.max(1, ordered.length);
        if (k === "escape" || (k === "." && e.modifiers.platform)) return this.close(cx);
        if (k === "f" && !e.modifiers.platform && !e.modifiers.control) { setShared(VIEW, view === "factory" ? "agents" : "factory"); watch(); cx.stop_propagation(); return cx.notify(); }
        if (view === "factory") return;
        if (k === "enter") return this.go(sel, cx);
        if (k === "tab") {
          const ids = [null, ...all.map((s) => s.id)];
          const i = ids.indexOf(scope);
          setShared(SCOPE, ids[(i + (e.modifiers.shift ? -1 : 1) + ids.length) % ids.length]);
          this.at = 0;
        } else if (k === "i") this.idleOpen = !this.idleOpen;
        else if (/^[1-9]$/.test(k) && this.promptOf(sel)) return (cx.stop_propagation(), this.answer(sel, Number(k) - 1, cx));
        else if (k === "right" || k === "down") this.at = (this.at + 1) % n;
        else if (k === "left" || k === "up") this.at = (this.at + n - 1) % n;
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .child(h_flex().h(58).flex_none().pt(10).pl(lights).pr(16).gap(16).items_center()
        .opacity(this.shown ? 1 : 0).transition("opacity", fade)
        .child(div().id("mc-title").text_size(16).font_semibold().text_color(fg).cursor_pointer().hover((h) => h.opacity(0.85))
          .on_mouse_down("left", stop).on_click((_e, cx) => this.close(cx)).child("Mission Control"))
        .child(div().flex_1())
        // Agents | Factory: the same window, two views.
        .child(h_flex().id("mc-views").h(38).p(3).gap(2).rounded(19).flex_none().items_center().bg(glass(t, 0.6))
          .children([["agents", "Agents"], ["factory", "Factory"]].map(([v, label]) => h_flex().id(`mc-v-${v}`).h_full().px(14).items_center().rounded(16)
            .text_size(14).text_color(view === v ? fg : t.muted)
            .when(view === v, (d) => d.font_medium().bg(glass(t, 0.65)))
            .when(view !== v, (d) => d.cursor_pointer().hover((h) => h.text_color(fg))
              .on_mouse_down("left", stop).on_click((_e, cx) => { setShared(VIEW, v); watch(); cx.notify(); }))
            .child(label)
            .when(v === "factory" && Boolean(store.on), (el) => el.child(div().ml(7).size(6).rounded(3).bg(fs?.error ? t.blocked : t.accent))))))
        .child(div().id("mc-x").size(38).flex_none().rounded(19).flex().items_center().justify_center().cursor_pointer()
          .bg(glass(t, 0.6)).text_color(t.muted).hover((h) => h.bg(glass(t, 0.65)).text_color(fg))
          .on_mouse_down("left", stop).on_click((_e, cx) => this.close(cx)).child(svg("mods/workspace-chrome/x.svg").size(15))))
      // The dark panel, like the spaces dock.
      .child(v_flex().id("mc-panel").flex_1().min_h(0).mt(10).mx(12).mb(12).rounded(16).bg(level(t).glass)
        .when(view === "factory", (el) => el.child(v_flex().flex_1().min_h(0).opacity(this.shown ? 1 : 0).transition("opacity", fade).child(factoryView())))
        .when(view === "agents", (el) => el.child(filters()).child(v_flex().id("mc-body").flex_1().min_h(0).overflow_y_scroll().px(20).py(18).gap(24)
          .opacity(this.shown ? 1 : 0).transition("opacity", fade)
          .children([...COLUMNS, ["idle", "Idle"]].map(section).filter(Boolean))
          .when(!list.length, (el) => el.child(div().text_color(t.muted).child("Nessun agente")))))
        .child(h_flex().h(36).flex_none().px(20).items_center().gap(16).text_size(11.5).text_color(t.muted).border_t(1).border_color(fg + "14")
          .opacity(this.shown ? 1 : 0).transition("opacity", fade)
          .when(view === "agents", (el) => el.child("↩ go").child("1–9 answer").child("arrows choose").child("tab space").child("i idle").child("f factory"))
          .when(view === "factory", (el) => el.child("click a worker to go").child("f agents"))
          .child("esc close")));
  }
}
