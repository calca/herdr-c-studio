// Mission Control: every agent as a card, grouped by what it needs from you.
// It is a layout of its own (layouts/c-studio-mc.json), so the dock and the
// terminals step aside and the window glass shows behind the cards.
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, agents, panes, run, theme, shared, setShared, window, layoutOptions, settings, hc } from "herdr";
import { parsePrompt, keysFor } from "./prompt.js";

const SCOPE = "c-studio-mc.space";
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

    const chip = (s) => {
      const on = (s?.id ?? null) === scope;
      return h_flex().id(`mc-f-${s?.id ?? "all"}`).h(38).px(16).items_center().rounded(19).flex_none().cursor_pointer().text_size(14)
        .text_color(on ? fg : t.muted).bg(glass(t, on ? 0.65 : 0.6))
        .when(on, (d) => d.font_medium())
        .hover((h) => h.bg(glass(t, 0.65)).text_color(fg))
        .on_mouse_down("left", stop).on_click((_e, cx) => { setShared(SCOPE, s?.id ?? null); this.at = 0; cx.notify(); })
        .child(s ? s.name : "All");
    };

    return v_flex().id("c-studio-mc").track_focus(this.handle).size_full().bg(level(t).canvas)
      .on_key_down((e, cx) => {
        const k = e.key, n = Math.max(1, ordered.length);
        if (k === "escape" || (k === "." && e.modifiers.platform)) return this.close(cx);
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
        .child(h_flex().gap(4).items_center().child(chip(null)).children(all.map(chip)))
        .child(div().id("mc-x").size(38).flex_none().rounded(19).flex().items_center().justify_center().cursor_pointer()
          .bg(glass(t, 0.6)).text_color(t.muted).hover((h) => h.bg(glass(t, 0.65)).text_color(fg))
          .on_mouse_down("left", stop).on_click((_e, cx) => this.close(cx)).child(svg("mods/workspace-chrome/x.svg").size(15))))
      // The dark panel, like the spaces dock.
      .child(v_flex().id("mc-panel").flex_1().min_h(0).mt(10).mx(12).mb(12).rounded(16).bg(level(t).glass)
        .child(v_flex().id("mc-body").flex_1().min_h(0).overflow_y_scroll().px(20).py(18).gap(24)
          .opacity(this.shown ? 1 : 0).transition("opacity", fade)
          .children([...COLUMNS, ["idle", "Idle"]].map(section).filter(Boolean))
          .when(!list.length, (el) => el.child(div().text_color(t.muted).child("Nessun agente"))))
        .child(h_flex().h(36).flex_none().px(20).items_center().gap(16).text_size(11.5).text_color(t.muted).border_t(1).border_color(fg + "14")
          .opacity(this.shown ? 1 : 0).transition("opacity", fade)
          .child("↩ go").child("1–9 answer").child("arrows choose").child("tab space").child("i idle").child("esc close")));
  }
}
