// Mission Control: every agent as a card, grouped by what it needs from you.
// It is a layout of its own (layouts/c-studio-mc.json), so the dock and the
// terminals step aside and the window glass shows behind the cards.
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea } from "gpui-base";
import { spaces, agents, panes, run, theme, shared, setShared, window, layoutOptions, settings, hc, openOverlay, nextCommand, home, exec, readTextFile } from "herdr";
import { parsePrompt, keysFor } from "./prompt.js";
import { factoryDot, factoryIconColor, factoryShown, mixTint } from "./ctas.js";
import { withRequest, requestId, workingNote, needsNote, GOAL_WORDS, boardSig, worktreeFolder, mergeBlocked,
  PANEL_MIN_WIDTH, PANEL_WIDTH, clickAction, kanzoBase, taskUrl, branchName, plain, recentComments,
  relocate, buttonClick, roleLabel, detailError, boardUrl, spaceAccent, onColor, goalChildren, noticeOf, NOTICE_MS, showDone, doneNote, leadNote, chipText } from "./factory.js";
import { openReusingTab } from "./open-tab.js";

const SCOPE = "c-studio-mc.space";
// The Factory (mods/c-studio-factory) runs its workers as agents; Mission Control is where it is watched.
const FACTORY = "c-studio-factory";
const FACTORY_SESSIONS = "c-studio-factory.sessions";
const FACTORY_STATUS = "c-studio-factory.status";
const VIEW = "c-studio-mc.view";
// Requests to the factory (goal, merge, sendback) and its answers, by request id.
const REQUESTS = "c-studio-factory.requests";
const RESULTS = "c-studio-factory.results";
// A timestamp: the palette asks for the New goal sheet.
const NEW_GOAL = "c-studio-mc.newGoal";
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
  ["done", "Ready"],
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

// The board's first read can take a while; until then the Factory view shows a skeleton.
const FIRST_LOAD_MS = 15000;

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
        // ⌘N in this layout (keys.json layout:c-studio-mc; the global ⌘N would make a space).
        if (cmd === "new-goal") { setShared(VIEW, "factory"); watch(); if (shared(FACTORY)?.space) this.openSheet(c); else c.notify(); }
      }
    });
    // The New goal sheet and the Send back field.
    this.sheet = false;
    this.typing = 0;
    this.draft = { title: "", description: "", comment: "" };
    this.goalTitle = InputState.new({ placeholder: "Title" });
    this.goalDesc = TextareaState.new({ placeholder: "Description", rows: 6 });
    this.backInput = InputState.new({ placeholder: "What should change?" });
    this.sendBack = null;
    const typing = (state) => {
      state.on("focus", () => { this.typing++; });
      state.on("blur", () => { this.typing = Math.max(0, this.typing - 1); });
    };
    [this.goalTitle, this.goalDesc, this.backInput].forEach(typing);
    this.goalTitle.on("change", (_e, c) => { this.draft.title = this.goalTitle.value(); c.notify(); });
    this.goalDesc.on("change", (_e, c) => { this.draft.description = this.goalDesc.value(); });
    this.backInput.on("change", (_e, c) => { this.draft.comment = this.backInput.value(); c.notify(); });
    this.goalTitle.on("submit", (e, c) => (e.secondary ? this.submitGoal(c) : this.goalDesc.focus()));
    this.goalDesc.on("submit", (e, c) => { if (e.secondary) this.submitGoal(c); });
    this.backInput.on("submit", (_e, c) => this.submitSendBack(c));
    // Requests sent from here, by ref (or "goal"), until the factory answers them.
    this.pending = new Map();
    this.failed = new Map();
    this.goalError = null;
    this.notice = null;
    this.newGoalSeen = 0;
    cx.timer.every(300, (c) => this.poll(c));
    // The card picked for the detail panel, and each task's detail while the panel is open.
    this.selected = null;
    this.details = new Map();
    this.width = 0;
    this.kanzo = kanzoBase(null);
    readTextFile(home() + "/kanzo/config.toml").then((text) => { this.kanzo = kanzoBase(text); }).catch(() => {});
    this.firstLoaded = Boolean(shared(FACTORY_STATUS)?.loaded);
    cx.timer.after(FIRST_LOAD_MS, (c) => { if (!this.firstLoaded) { this.firstLoaded = true; c.notify(); } });
    // System Settings › Accessibility › Reduce motion stills the skeleton's shimmer.
    this.still = false;
    exec("defaults", ["read", "com.apple.universalaccess", "reduceMotion"])
      .then((r) => { if (String(r?.stdout ?? "").trim() === "1") { this.still = true; cx.notify(); } }).catch(() => {});
  }

  // A card click: the detail panel when there is room, else the agent at work, else the task in Kanzo.
  pick(card, agent, cx) {
    const act = clickAction({ width: this.width, agent });
    if (act === "session") return this.go(agent, cx);
    if (act === "kanzo") return this.openKanzo(card.id);
    if (this.selected?.ref === card.ref && this.selected?.column === card.column) return this.unselect(cx);
    this.selected = card;
    if (!this.details.has(card.id)) this.loadDetail(card.id, cx, card.column === "goal");
    cx.notify();
  }

  // The task as Kanzo has it, for the panel (also its Retry).
  // A goal also reads the board, for its tasks.
  loadDetail(id, cx, goal) {
    this.details.set(id, { loading: true });
    cx.spawn(async (c) => {
      let status = 0;
      try {
        const r = await fetch(`${this.kanzo}/api/tasks/${id}`);
        status = r.status;
        if (!r.ok) throw new Error(`Kanzo ${r.status}`);
        const d = await r.json();
        let board = null;
        if (goal) { try { board = (await (await fetch(`${this.kanzo}/api/board`)).json()).tasks ?? []; } catch { board = null; } }
        if (this.details.has(id)) this.details.set(id, { task: d.task ?? {}, comments: recentComments(d.comments), board });
      } catch {
        if (this.details.has(id)) this.details.set(id, { error: detailError(status) });
      }
      c.notify();
    });
    cx.notify();
  }

  unselect(cx) {
    this.selected = null;
    this.details.clear();
    cx.notify();
  }

  // The task in Kanzo's board, or the project's board when no id is given.
  openKanzo(id) {
    const project = (shared(FACTORY) ?? {}).spaces?.[shared(FACTORY)?.space]?.project;
    if (project) openReusingTab(exec, id != null ? taskUrl(this.kanzo, project, id) : boardUrl(this.kanzo, project));
  }

  // The palette's New goal…, and the factory's answers to this view's requests.
  poll(c) {
    const at = shared(NEW_GOAL) ?? 0;
    if (at > this.newGoalSeen && Date.now() - at < 10000) {
      this.newGoalSeen = at;
      if (shared(FACTORY)?.space) { setShared(VIEW, "factory"); this.openSheet(c); }
    }
    // Redraw once a failed Merge can be tried again.
    for (const f of this.failed.values()) if (!f.sendback && !f.retry && !mergeBlocked(f, Date.now())) { f.retry = true; c.notify(); }
    if (!this.pending.size) return;
    const results = shared(RESULTS) ?? {};
    for (const [key, p] of this.pending) {
      const r = results[p.id];
      if (!r) continue;
      this.pending.delete(key);
      if (p.kind === "goal") this.goalError = r.ok ? null : r.error ?? "The goal wasn't created";
      else if (noticeOf(r)) {
        const notice = { text: noticeOf(r) };
        this.notice = notice;
        c.timer.after(NOTICE_MS, (c2) => { if (this.notice === notice) { this.notice = null; c2.notify(); } });
      } else if (p.kind === "merge" && !r.ok) this.failed.set(key, { error: r.error ?? "Merge failed", sig: boardSig(shared(FACTORY_STATUS)), at: Date.now() });
      else if (!r.ok) this.failed.set(key, { error: r.error ?? "Send back failed", sig: boardSig(shared(FACTORY_STATUS)), sendback: true });
      c.notify();
    }
  }

  request(req) {
    const id = requestId();
    setShared(REQUESTS, withRequest(shared(REQUESTS), { id, ...req, at: Date.now() }));
    return id;
  }

  openSheet(cx) {
    if (this.leaving) return;
    this.sheet = true;
    this.goalError = null;
    this.draft.title = this.draft.description = "";
    this.goalTitle.set_value("");
    this.goalDesc.set_value("");
    this.goalTitle.focus();
    cx.timer.after(40, () => { if (this.sheet) this.goalTitle.focus(); });
    cx.notify();
  }

  closeSheet(cx) {
    this.sheet = false;
    this.goalTitle.blur();
    this.goalDesc.blur();
    this.handle.focus();
    cx.notify();
  }

  submitGoal(cx) {
    const title = this.goalTitle.value().trim();
    if (!title) return;
    const id = this.request({ kind: "goal", title, description: this.goalDesc.value().trim() });
    this.pending.set("goal", { id, kind: "goal" });
    this.goalError = null;
    this.closeSheet(cx);
  }

  merge(q, cx) {
    if (this.pending.has(q.ref)) return;
    this.failed.delete(q.ref);
    this.pending.set(q.ref, { id: this.request({ kind: "merge", ref: q.ref }), kind: "merge" });
    cx.notify();
  }

  toggleSendBack(q, cx) {
    if (this.sendBack === q.ref) {
      this.sendBack = null;
      this.backInput.blur();
      this.handle.focus();
    } else {
      this.sendBack = q.ref;
      this.draft.comment = "";
      this.backInput.set_value("");
      this.backInput.focus();
    }
    cx.notify();
  }

  submitSendBack(cx) {
    const ref = this.sendBack, comment = this.backInput.value().trim();
    if (!ref || !comment || this.pending.has(ref)) return;
    this.failed.delete(ref);
    this.pending.set(ref, { id: this.request({ kind: "sendback", ref, comment }), kind: "sendback" });
    this.sendBack = null;
    this.backInput.blur();
    this.handle.focus();
    cx.notify();
  }

  // The task's worker or reviewer tab when it has one, else its worktree in a new tab.
  changes(q, cx) {
    const s = (shared(FACTORY_SESSIONS) ?? []).find((x) => x.ref === q.ref && x.role !== "lead");
    const a = s && agents().find((x) => x.address === s.terminal);
    if (a) return this.go(a, cx);
    const store = shared(FACTORY) ?? {};
    const repo = spaces().find((x) => x.id === store.space)?.folder;
    const project = store.spaces?.[store.space]?.project;
    if (!repo || !project) return;
    const folder = s?.worktree ?? worktreeFolder({ directory: settings()?.worktrees?.directory, home: home(), repo, project, id: q.id });
    run("tab.new", { space: store.space, folder });
    this.close(cx);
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
    // The accent is the color of the factory project's space (this layout keeps the base theme);
    // the theme's accent when there is no factory space or it has no color.
    const base = theme();
    const factorySpace = spaces().find((x) => x.id === shared(FACTORY)?.space);
    const accent = spaceAccent(shared("space.colors"), factorySpace, base, base.accent.slice(0, 7));
    const t = { ...base, accent, accent_foreground: accent === base.accent.slice(0, 7) ? base.accent_foreground : onColor(accent) };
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
    const lights = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen ? 96 : 16;
    // The tab bar's round buttons, in the same place; the current view is the lit one.
    const activeSpace = spaces().find((x) => x.active);
    const activeTint = spaceAccent(shared("space.colors"), activeSpace, base, null);
    const round = (id, on) => div().id(id).size(38).flex().flex_none().items_center().justify_center().rounded(19)
      .bg(on ? mixTint(glass(t, 0.65), activeTint) : glass(t, 0.6)).text_color(on ? fg : t.muted).cursor_pointer()
      .when(!on, (el) => el.hover((s) => s.bg(glass(t, 0.65)).text_color(fg)))
      .on_mouse_down("left", stop);
    const factoryColor = factoryIconColor(fs, factorySpace && spaceAccent(shared("space.colors"), factorySpace, base, null));
    const dot = factoryDot(fs);
    const ctas = [
      round("mc-space", false).tooltip("Back to the space ⌘.").on_click((_e, cx) => this.close(cx)).child(svg("mods/workspace-chrome/layers.svg").size(15)),
      round("mc-agents", view === "agents").tooltip("Agents").on_click((_e, cx) => { setShared(VIEW, "agents"); cx.notify(); }).child(svg("mods/c-studio-mc/mc.svg").size(14)),
      ...(factoryShown(store, fs) ? [round("mc-factory-open", view === "factory").tooltip(fs?.error ? String(fs.error) : "Factory")
        .on_click((_e, cx) => { setShared(VIEW, "factory"); watch(); cx.notify(); })
        .when(Boolean(factoryColor), (el) => el.text_color(factoryColor)).relative()
        .child(svg("mods/c-studio-mc/kanban.svg").size(15))
        .when(dot !== "none", (el) => el.child(div().absolute().top(8).right(8).size(8).rounded(4).bg(dot === "error" ? (t.ansi1 ?? t.blocked) : t.blocked)))] : []),
    ];
    const where = (a) => {
      const p = byPane.get(a.pane);
      const repo = p?.cwd ? p.cwd.replace(/\/+$/, "").split("/").pop() || "/" : null;
      return repo ? (p.branch ? `${repo} · ${p.branch}` : repo) : `tab ${a.tab_index + 1}`;
    };
    // One mark per state, as the dock and tab bar draw it: spinner, pulsing dot, solid dot, dim.
    // Still (an empty column's header): a quiet dot in the state's color, nothing moving.
    const mark = (st, size, still = false) => still
      ? div().size(size).rounded(size / 2).flex_none().bg(t[st] ?? t.dim).opacity(0.45)
      : st === "working"
      ? svg("mods/workspace-chrome/spinner.svg").size(size + 4).flex_none().text_color(t.working).spin(1200)
      : div().size(size).rounded(size / 2).flex_none().bg(t[st] ?? t.dim)
        .when(st === "blocked", (d) => d.loop("opacity", { from: 0.35, to: 1, period: 1400 }));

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
    // A board card; the one shown in the detail panel is lifted a little.
    const cardBase = (el, onClick, selected) => el.rounded(12)
      .bg(selected ? t.accent + "1a" : "#00000018").border(1).border_color(selected ? t.accent + "99" : fg + "14")
      .when(Boolean(onClick), (d) => d.cursor_pointer().hover((h) => h.bg(fg + "14")).on_mouse_down("left", stop).on_click((_e, cx) => onClick(cx)));
    // The goal a task belongs to, as a small chip on its card (not on the goal's own card or its lead's).
    const goalChip = (q) => {
      const g = !q.goal && q.role !== "lead" && q.g != null ? (fs?.goals ?? []).find((x) => x.id === q.g) : null;
      if (!g) return null;
      return h_flex().id(`mc-chip-${q.ref}`).flex_none().max_w(130).h(18).px(6).gap(4).items_center().rounded(9).bg(fg + "14").cursor_pointer()
        .hover((h) => h.bg(fg + "1f")).text_size(11).text_color(t.muted)
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => { cx.stop_propagation(); this.pick({ ref: g.ref, id: g.id, title: g.title, column: "goal", role: "lead" }, null, cx); })
        .tooltip(g.title ?? g.ref)
        .child(div().size(5).rounded(3).flex_none().bg(t.accent))
        .child(div().truncate().child(chipText(g.title)));
    };
    const taskCard = (id, q, note, noteColor, onClick, lead, selected, badge) => cardBase(v_flex().id(id).w_full().flex_none().px(12).py(10).gap(5), onClick, selected)
      .child(h_flex().gap(8).items_center()
        .when(Boolean(lead), (el) => el.child(lead))
        .child(div().flex_1().min_w(0).truncate().text_size(13).font_medium().text_color(fg).child(q.title ?? q.ref))
        .when(Boolean(badge), (el) => el.child(badge))
        .child(div().flex_none().text_size(11.5).font_medium().text_color(t.dim).child(`#${q.id}`)))
      .when(Boolean(note) || Boolean(goalChip(q)), (el) => el.child(h_flex().gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(noteColor ?? t.muted).child(note ?? ""))
        .when(Boolean(goalChip(q)), (r) => r.child(goalChip(q)))));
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
      const agentsLine = !on ? "Off" : `${fs?.running ?? 0} of ${fs?.cap ?? 0} agents`;
      const sw = div().id("mc-factory-switch").w(34).h(20).p(2).flex_none().flex().items_center().rounded(10).cursor_pointer()
        .bg(on ? t.accent : fg + "26").when(on, (d) => d.justify_end())
        .on_mouse_down("left", stop).on_click((_e, cx) => { setShared(FACTORY, { ...store, on: !on }); cx.notify(); })
        .child(div().size(16).rounded(8).bg("#ffffff"));
      const agentOf = new Map(agents().map((a) => [a.address, a]));
      const sessions = shared(FACTORY_SESSIONS) ?? [];
      const sessionOf = (ref, role) => sessions.find((x) => x.ref === ref && x.role === role);
      // Card clicks: the detail panel when it fits, else the agent's session, else Kanzo.
      const wide = this.width >= PANEL_MIN_WIDTH;
      const agentFor = (ref) => {
        const x = sessions.find((y) => y.ref === ref && y.role !== "lead" && agentOf.has(y.terminal)) ?? sessions.find((y) => y.ref === ref && agentOf.has(y.terminal));
        return x ? agentOf.get(x.terminal) : null;
      };
      // The selection follows its task across columns, and closes once the task leaves the board.
      if (this.selected && fs?.loaded) {
        const next = relocate(this.selected, fs);
        if (!next) { this.selected = null; this.details.clear(); } else this.selected = next;
      }
      // Done is the first column to go when the board gets narrow (as showDone says).
      const done = showDone(this.width, wide && Boolean(this.selected));
      const isSel = (ref, column) => wide && this.selected?.ref === ref && this.selected?.column === column;
      const pickOf = (q, column, a, role) => (cx) => this.pick({ ref: q.ref, id: q.id, title: q.title, column, role: role ?? null }, a, cx);
      const working = (fs?.working ?? []).map((w) => {
        const a = w.terminal ? agentOf.get(w.terminal) : null;
        const st = a?.status ?? "working";
        if (w.role === "lead") {
          // The lead: an accent bar on the left edge and a LEAD badge; its second line names the goal it runs.
          const goal = (fs?.goals ?? []).find((x) => x.id === w.g);
          const badge = div().flex_none().h(16).px(6).flex().items_center().rounded(5).bg(t.accent + "26")
            .text_size(10).font_semibold().text_color(t.accent).child("LEAD");
          return taskCard(`mc-w-${w.ref}-${w.role}`, w, leadNote(goal, w.title), null,
            pickOf(w, "working", a, w.role), mark(st, 7), isSel(w.ref, "working"), badge)
            .relative().overflow_hidden()
            .child(div().absolute().left(0).top(0).bottom(0).w(3).bg(t.accent));
        }
        return taskCard(`mc-w-${w.ref}-${w.role}`, w, workingNote(w.role, sessionOf(w.ref, w.role)?.started, ago), null,
          pickOf(w, "working", a, w.role), mark(st, 7), isSel(w.ref, "working"));
      });
      const ring = (color) => div().size(8).rounded(4).flex_none().border(1.5).border_color(color);
      const waitsOn = (q) => `waits on ${q.waiting.map((w) => `#${w}`).join(", ")}`;
      const dot = (color) => div().size(8).rounded(4).flex_none().bg(color);
      const sig = boardSig(fs);
      for (const [ref, f] of this.failed) if (f.sig !== sig) this.failed.delete(ref);

      // Small buttons on a Review card.
      const btn = (id, label, kind, enabled, action) => div().id(id).h(24).px(10).flex().items_center().rounded(7).flex_none()
        .text_size(12).font_medium()
        .bg(kind === "primary" ? t.accent : kind === "on" ? fg + "26" : fg + "14")
        .text_color(kind === "primary" ? t.accent_foreground : fg)
        .when(!enabled, (d) => d.opacity(0.45))
        .when(enabled, (d) => d.cursor_pointer().hover((h) => (kind === "primary" ? h.opacity(0.85) : h.bg(fg + "1f"))))
        // Disabled too: a click on the button never selects the card under it.
        .on_mouse_down("left", stop).on_click(buttonClick(enabled, action))
        .child(label);
      const mergeCard = (q) => {
        const pend = this.pending.get(q.ref), fail = this.failed.get(q.ref);
        const open = this.sendBack === q.ref;
        const note = pend ? (pend.kind === "merge" ? "Merging…" : "Sending back…") : fail?.error ?? null;
        return cardBase(v_flex().id(`mc-m-${q.ref}`).w_full().flex_none().px(12).py(10).gap(6), pickOf(q, "merge", agentFor(q.ref)), isSel(q.ref, "merge"))
          .child(h_flex().gap(8).items_center()
            .child(div().flex_1().min_w(0).truncate().text_size(13).font_medium().text_color(fg).child(q.title ?? q.ref))
            .child(div().flex_none().text_size(11.5).font_medium().text_color(t.dim).child(`#${q.id}`)))
          .when(Boolean(q.summary), (el) => el.child(div().truncate().text_size(11.5).text_color(t.muted).child(plain(q.summary))))
          .when(Boolean(q.stats), (el) => el.child(h_flex().gap(6).items_center().text_size(11.5).font_medium()
            .child(div().text_color(t.done).child(`+${q.stats.added}`))
            .child(div().text_color(t.blocked).child(`−${q.stats.removed}`))))
          .when(Boolean(note), (el) => el.child(div().truncate().text_size(11.5).text_color(fail && !pend ? t.blocked : t.dim).child(note)))
          .child(h_flex().mt(2).gap(6).flex_wrap().items_center()
            .child(btn(`mc-merge-${q.ref}`, "Merge", "primary", !pend && !mergeBlocked(fail, Date.now()), (cx) => this.merge(q, cx)))
            .child(btn(`mc-changes-${q.ref}`, "Changes", null, true, (cx) => this.changes(q, cx)))
            .child(btn(`mc-back-${q.ref}`, "Send back", open ? "on" : null, !pend, (cx) => this.toggleSendBack(q, cx))))
          .when(open, (el) => el.child(h_flex().gap(6).items_center()
            .child(div().id(`mc-back-field-${q.ref}`).flex_1().min_w(0).h(28).px(8).flex().items_center().rounded(7)
              .bg(fg + "0f").border(1).border_color(fg + "1f").cursor_text().on_mouse_down("left", stop).on_click((_e, cx) => cx.stop_propagation())
              .child(Input.new(this.backInput).w_full().text_size(12)))
            .child(btn(`mc-send-${q.ref}`, "Send", "primary", Boolean(this.draft.comment.trim()), (cx) => this.submitSendBack(cx)))));
      };

      // Goals: one pill each, with how many of its tasks are done.
      const goals = fs?.goals ?? [];
      const goalColor = (st) => (st === "running" ? t.accent : st === "waiting" ? t.blocked : st === "finished" ? t.done : t.muted);
      const goalPill = (g) => {
        const lead = sessions.find((x) => x.role === "lead" && x.goal === g.id);
        const a = lead ? agentOf.get(lead.terminal) : null;
        const frac = g.total ? Math.min(1, g.done / g.total) : 0;
        // Like a card: the detail panel when it fits, else the goal in Kanzo.
        const picked = isSel(g.ref, "goal");
        // While its lead runs: a spinner for the dot, an accent border and a light accent tint.
        const running = g.state === "running" && Boolean(lead);
        return h_flex().id(`mc-goal-${g.ref}`).h(30).pl(10).pr(12).gap(8).items_center().rounded(15).flex_none()
          .bg(picked ? t.accent + "1a" : running ? t.accent + "12" : fg + "0d").border(1).border_color(picked ? t.accent + "99" : running ? t.accent + "66" : fg + "14")
          .cursor_pointer().hover((h) => h.bg(fg + "14")).on_mouse_down("left", stop)
          .on_click((_e, cx) => this.pick({ ref: g.ref, id: g.id, title: g.title, column: "goal", role: "lead" }, null, cx))
          .child(running ? svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.accent).spin(1200) : dot(goalColor(g.state)))
          .child(div().max_w(220).truncate().text_size(12.5).font_medium().text_color(fg).child(g.title ?? g.ref))
          .child(div().w(60).h(4).flex_none().rounded(2).bg(fg + "1a").overflow_hidden()
            .child(div().h_full().w(Math.round(60 * frac)).rounded(2).bg(g.state === "finished" ? t.done : t.accent)))
          .child(div().flex_none().text_size(11.5).text_color(t.muted).child(`${g.done}/${g.total}`))
          .child(div().flex_none().text_size(11.5).text_color(g.state === "queued" ? t.dim : goalColor(g.state)).child(GOAL_WORDS[g.state] ?? g.state));
      };

      const newGoalBtn = h_flex().id("mc-new-goal").h(28).pl(9).pr(12).gap(5).flex_none().items_center().rounded(14).cursor_pointer()
        .bg(fg + "0f").text_size(12.5).font_medium().text_color(t.muted).hover((h) => h.bg(fg + "1a").text_color(fg))
        .on_mouse_down("left", stop).on_click((_e, cx) => this.openSheet(cx))
        .tooltip("New goal  ⌘N")
        .child(svg("mods/workspace-chrome/plus.svg").size(13)).child("New goal");
      const headError = fs?.error ?? this.goalError;

      // The New goal sheet: a card over the board, like the settings sheet.
      const leadCap = fs?.leadCap ?? 1;
      const canStart = Boolean(this.draft.title.trim());
      const line = fg + "12";
      const sheetBtn = (id, label, primary, enabled, action) => div().id(id).h(28).px(14).flex().items_center().rounded(7)
        .text_size(13).font_medium().bg(primary ? t.accent : t.raised).text_color(primary ? t.accent_foreground : fg)
        .when(!enabled, (d) => d.opacity(0.45))
        .when(enabled, (d) => d.cursor_pointer().hover((h) => h.opacity(0.85)).on_mouse_down("left", stop).on_click((_e, cx) => action(cx)))
        .child(label);
      const sheet = () => div().id("mc-sheet").absolute().inset_0().flex().items_center().justify_center().bg("#00000033")
        .on_mouse_down("left", stop)
        .child(v_flex().id("mc-sheet-card").w(460).p(20).gap(14).rounded(12).bg(t.popover.slice(0, 7) + "eb")
          .border(1).border_color(fg + "1a").shadow_lg()
          .child(v_flex().gap(3)
            .child(div().text_size(15).font_semibold().text_color(fg).child("New goal"))
            .child(div().text_size(12.5).text_color(t.muted).child(project ?? "")))
          .child(v_flex().id("mc-sheet-form").rounded(10).bg(fg + "0a").border(1).border_color(line)
            .child(h_flex().id("mc-sheet-title").h(42).px(14).items_center().border_b(1).border_color(line).cursor_text()
              .child(Input.new(this.goalTitle).w_full().text_size(13)))
            .child(div().id("mc-sheet-desc").px(14).py(10).cursor_text()
              .child(Textarea.new(this.goalDesc).w_full().text_size(13))))
          .child(h_flex().gap(10).items_center()
            .child(div().flex_1().min_w(0).text_size(12).text_color(leadCap === 0 ? t.blocked : t.muted)
              .child(leadCap === 0 ? "A goal needs at least 2 agents" : "Starts when an agent is free"))
            .child(sheetBtn("mc-sheet-cancel", "Cancel", false, true, (cx) => this.closeSheet(cx)))
            .child(sheetBtn("mc-sheet-start", "Start goal", true, canStart, (cx) => this.submitGoal(cx)))));

      // Until the first board read: the board's shape, gently breathing (still with Reduce motion).
      if (fs?.loaded || fs?.error) this.firstLoaded = true;
      const loading = !this.firstLoaded;
      const shimmer = (el) => (this.still ? el.opacity(0.7) : el.loop("opacity", { from: 0.45, to: 0.9, period: 1600 }));
      const bar = (w, h = 9, color) => div().w(w).h(h).flex_none().rounded(h / 2).bg(color ?? fg + "1a");
      const ghostCard = (i, lines) => v_flex().id(`mc-ghost-${i}`).w_full().flex_none().px(12).py(12).gap(8).rounded(12)
        .bg("#00000014").border(1).border_color(fg + "0f")
        .child(h_flex().gap(8).items_center().child(bar(lines[0])).child(div().flex_1()).child(bar(22)))
        .when(lines.length > 1, (d) => d.child(bar(lines[1], 7, fg + "12")));
      const SKELETON = [
        ["needs", "Needs you", dot(fg + "26"), [[120, 110]]],
        ["queue", "Queue", ring(t.muted), [[150, 90], [120, 70], [170]]],
        ["working", "Working", dot(fg + "26"), [[140, 100], [110, 80]]],
        ["merge", "Review", dot(fg + "26"), [[160, 60], [130, 90]]],
        ["done", "Done", dot(fg + "26"), [[130, 60], [150, 60]]],
      ].filter(([key]) => key !== "done" || done);
      const skeletonBoard = () => h_flex().id("mc-board-skeleton").flex_1().min_w(0).px(20).py(18).gap(16).items_start()
        .children(SKELETON.map(([key, label, d, cards]) => v_flex().id(`mc-sk-${key}`).flex_1().min_w(0).gap(10)
          .child(h_flex().gap(8).items_center().child(d).child(div().text_size(12).font_semibold().text_color(t.dim).child(label.toUpperCase())))
          .child(shimmer(v_flex().gap(8).children(cards.map((lines, i) => ghostCard(`${key}-${i}`, lines)))))));

      // The detail panel: the selected task as Kanzo has it, and where to go next.
      const detailPanel = () => {
        const sel = this.selected;
        const d = this.details.get(sel.id) ?? { loading: true };
        const isGoal = sel.column === "goal";
        const live = (fs?.[isGoal ? "goals" : sel.column] ?? []).find((x) => x.ref === sel.ref) ?? {};
        const ses = isGoal
          ? sessions.find((x) => x.role === "lead" && x.goal === sel.id) ?? null
          : sessions.find((x) => x.ref === sel.ref && (!sel.role || x.role === sel.role)) ?? null;
        const agent = isGoal ? (ses ? agentOf.get(ses.terminal) ?? null : null)
          : sel.column === "working" ? (live.terminal ? agentOf.get(live.terminal) : null) : agentFor(sel.ref);
        const children = isGoal && d.board ? goalChildren(d.board, project, sel.id, fs) : null;
        const tags = d.task?.tags ?? [];
        const role = isGoal ? (ses ? "lead" : null) : live.role ?? sel.role ?? ses?.role ?? (tags.includes("goal") ? "lead" : null);
        const COLUMN_NAMES = { needs: "Needs you", queue: "Queue", working: "Working", merge: "Review", done: "Done", goal: "Goal" };
        const branch = ses?.branch ?? (sel.column === "working" || sel.column === "merge" ? branchName(project, sel.id, tags) : null);
        const stats = live.stats;
        const label = (text) => div().text_size(11).font_semibold().text_color(t.dim).child(text.toUpperCase());
        const fact = (k, v, color) => h_flex().gap(10).items_start()
          .child(div().w(64).flex_none().text_size(12).text_color(t.muted).child(k))
          .child(div().flex_1().min_w(0).text_size(12).text_color(color ?? fg).child(v));
        const action = (id, text, primary, onClick) => div().id(id).h(28).px(12).flex().items_center().justify_center().rounded(7).flex_1()
          .text_size(12.5).font_medium().cursor_pointer()
          .bg(primary ? t.accent : fg + "14").text_color(primary ? t.accent_foreground : fg)
          .hover((h) => (primary ? h.opacity(0.85) : h.bg(fg + "1f")))
          .on_mouse_down("left", stop).on_click((_e, cx) => onClick(cx))
          .child(text);
        const when = (iso) => { const ms = Date.parse(iso ?? ""); return Number.isNaN(ms) ? "" : ago(ms); };
        const description = plain(d.task?.description);
        return v_flex().id("mc-detail").w(PANEL_WIDTH).flex_none().h_full().pt(18).pb(18).pr(20)
          .child(v_flex().id("mc-detail-card").flex_1().min_h(0).rounded(12).bg("#00000018").border(1).border_color(fg + "14")
            .on_mouse_down("left", stop)
            .child(h_flex().px(14).pt(12).pb(10).gap(8).items_start()
              .child(v_flex().flex_1().min_w(0).gap(3)
                .child(div().text_size(14).font_semibold().text_color(fg).child(d.task?.title ?? sel.title ?? sel.ref))
                .child(div().text_size(12).text_color(t.muted).child(sel.ref)))
              .child(div().id("mc-detail-close").size(24).flex_none().rounded(12).flex().items_center().justify_center().cursor_pointer()
                .text_color(t.muted).hover((h) => h.bg(fg + "14").text_color(fg))
                .on_mouse_down("left", stop).on_click((_e, cx) => this.unselect(cx)).tooltip("Close  esc")
                .child(svg("mods/workspace-chrome/x.svg").size(13))))
            .child(v_flex().id("mc-detail-body").flex_1().min_h(0).overflow_y_scroll().px(14).pb(12).gap(14)
              .child(v_flex().gap(6).pt(2)
                .child(fact("Column", COLUMN_NAMES[sel.column] ?? sel.column))
                .when(Boolean(d.task?.status) && !isGoal, (el) => el.child(fact("Status", d.task.status, t.muted)))
                .when(isGoal && Boolean(live.state), (el) => el.child(fact("State", GOAL_WORDS[live.state] ?? live.state, t.muted)))
                .when(isGoal && live.total != null, (el) => el.child(h_flex().gap(10).items_center()
                  .child(div().w(64).flex_none().text_size(12).text_color(t.muted).child("Progress"))
                  .child(div().w(90).h(4).flex_none().rounded(2).bg(fg + "1a").overflow_hidden()
                    .child(div().h_full().w(Math.round(90 * (live.total ? Math.min(1, live.done / live.total) : 0))).rounded(2)
                      .bg(live.state === "finished" ? t.done : t.accent)))
                  .child(div().text_size(12).text_color(t.muted).child(`${live.done}/${live.total} done`))))
                .when(Boolean(role), (el) => el.child(fact("Role", roleLabel(role), t.muted)))
                .when(Boolean(branch), (el) => el.child(fact("Branch", branch, t.muted)))
                .when(Boolean(stats), (el) => el.child(h_flex().gap(10).items_start()
                  .child(div().w(64).flex_none().text_size(12).text_color(t.muted).child("Changes"))
                  .child(h_flex().gap(6).text_size(12).font_medium()
                    .child(div().text_color(t.done).child(`+${stats.added}`))
                    .child(div().text_color(t.blocked).child(`−${stats.removed}`))
                    .child(div().font_normal().text_color(t.muted).child(`${stats.files} file${stats.files === 1 ? "" : "s"}`))))))
              .when(Boolean(d.loading), (el) => el.child(shimmer(v_flex().gap(8).pt(4)
                .child(bar(70, 7, fg + "14")).child(bar(280)).child(bar(240)).child(bar(180))
                .child(div().h(6)).child(bar(80, 7, fg + "14")).child(bar(260)).child(bar(200)))))
              .when(Boolean(d.error), (el) => el.child(h_flex().gap(10).items_center()
                .child(div().flex_1().min_w(0).text_size(12).text_color(t.blocked).child(d.error))
                .child(div().id("mc-detail-retry").h(24).px(10).flex().items_center().rounded(7).flex_none().cursor_pointer()
                  .text_size(12).font_medium().bg(fg + "14").text_color(fg).hover((h) => h.bg(fg + "1f"))
                  .on_mouse_down("left", stop).on_click((_e, cx) => this.loadDetail(sel.id, cx, isGoal))
                  .child("Retry"))))
              .when(Boolean(d.task), (el) => el
                .child(v_flex().gap(6).child(label("Description"))
                  .child(div().text_size(12.5).text_color(description ? fg : t.dim).child(description ? (description.length > 700 ? description.slice(0, 699) + "…" : description) : "No description")))
                .when(isGoal, (el) => el.child(v_flex().gap(6).child(label("Tasks"))
                  .when(!children, (c) => c.child(div().text_size(12).text_color(t.dim).child("Couldn't read the board")))
                  .when(Boolean(children) && !children.length, (c) => c.child(div().text_size(12).text_color(t.dim).child("No tasks yet: the lead plans them")))
                  .children((children ?? []).map((c) => h_flex().id(`mc-detail-t-${c.id}`).gap(8).items_center().px(10).py(6).rounded(8).bg(fg + "0a")
                    .child(c.done ? svg("mods/workspace-chrome/check.svg").size(12).flex_none().text_color(t.done) : div().size(8).mx(2).rounded(4).flex_none().border(1.5).border_color(t.muted))
                    .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(c.done ? t.muted : fg).child(c.title))
                    .child(div().flex_none().text_size(11.5).text_color(t.dim).child(`#${c.id}`))
                    .child(div().flex_none().text_size(11.5).text_color(t.muted).child(c.where))))))
                .child(v_flex().gap(8).child(label("Comments"))
                  .when(!d.comments.length, (c) => c.child(div().text_size(12).text_color(t.dim).child("No comments")))
                  .children(d.comments.map((c, i) => v_flex().id(`mc-detail-c-${i}`).gap(3).px(10).py(8).rounded(8).bg(fg + "0a")
                    .child(h_flex().gap(6).text_size(11.5)
                      .child(div().font_medium().text_color(t.muted).child(c.author || "Someone"))
                      .child(div().text_color(t.dim).child(when(c.at))))
                    .child(div().text_size(12).text_color(fg).child(c.body)))))))
            .child(h_flex().px(14).py(12).gap(8).border_t(1).border_color(fg + "12")
              .when(Boolean(agent), (el) => el.child(action("mc-detail-session", "Open session", true, (cx) => this.go(agent, cx))))
              .child(action("mc-detail-kanzo", "Open in Kanzo", !agent, () => this.openKanzo(sel.id)))));
      };

      return v_flex().flex_1().min_h(0).relative()
        .child(h_flex().id("mc-factory").h(48).flex_none().px(20).gap(10).items_center().border_b(1).border_color(fg + "14")
          .child(div().text_size(13).font_semibold().text_color(fg).child(project ?? "No project"))
          .child(div().text_size(12.5).text_color(t.muted).child(spaceName && spaceName !== project ? `${spaceName} · ${agentsLine}` : agentsLine))
          .when(Boolean(headError), (el) => el.child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.blocked).child(headError)))
          .when(!headError && Boolean(this.notice), (el) => el.child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.muted).child(this.notice.text)))
          .when(!headError && !this.notice, (el) => el.child(div().flex_1()))
          .child(newGoalBtn)
          .child(settingsBtn("mc-factory-settings"))
          .child(div().id("mc-kanzo-board").size(28).flex_none().rounded(14).flex().items_center().justify_center().cursor_pointer()
            .text_color(t.muted).hover((h) => h.bg(fg + "14").text_color(fg))
            .on_mouse_down("left", stop).on_click(() => this.openKanzo(null))
            .tooltip("Open Kanzo board")
            .child(svg("mods/c-studio-mc/kanban.svg").size(15)))
          .child(sw))
        .when(loading, (el) => el.child(h_flex().id("mc-goals-skeleton").flex_none().px(20).py(10).gap(8).items_center()
          .border_b(1).border_color(fg + "14")
          .child(shimmer(h_flex().h(30).w(250).pl(10).pr(12).gap(8).items_center().rounded(15).bg(fg + "0a").border(1).border_color(fg + "0f")
            .child(div().size(8).rounded(4).bg(fg + "1a")).child(bar(120, 8)).child(bar(60, 4))))))
        .when(!loading && goals.length > 0, (el) => el.child(h_flex().id("mc-goals").flex_none().px(20).py(10).gap(8).items_center().flex_wrap()
          .border_b(1).border_color(fg + "14")
          .children(goals.map(goalPill))
          .when(leadCap === 0, (r) => r.child(div().text_size(12).text_color(t.dim).child("A goal needs at least 2 agents")))))
        .child(h_flex().id("mc-main").flex_1().min_h(0).items_start()
        .when(loading, (el) => el.child(skeletonBoard()))
        .when(!loading, (el) => el.child(h_flex().id("mc-board").flex_1().min_w(0).h_full().overflow_y_scroll().px(20).py(18).gap(16).items_start()
          .child(column("needs", "Needs you", mark("blocked", 8, !(fs?.needs ?? []).length),
            (fs?.needs ?? []).map((q) => taskCard(`mc-n-${q.ref}`, q, needsNote(q), q.finished ? t.done : t.blocked,
              pickOf(q, "needs", agentFor(q.ref)), null, isSel(q.ref, "needs"))), "All clear"))
          .child(column("queue", "Queue", ring(t.muted),
            (fs?.queue ?? []).map((q) => taskCard(`mc-q-${q.ref}`, q, q.waiting.length ? waitsOn(q) : "next", q.waiting.length ? t.dim : t.muted,
              pickOf(q, "queue", agentFor(q.ref)), null, isSel(q.ref, "queue"))),
            "Nothing to take"))
          .child(column("working", "Working", mark("working", 8, !working.length), working, "Nobody working"))
          .child(column("merge", "Review", dot(t.accent), (fs?.merge ?? []).map(mergeCard), "Nothing to review"))
          .when(done, (el) => el.child(column("done", "Done", mark("done", 8, !(fs?.done ?? []).length),
            (fs?.done ?? []).map((q) => taskCard(`mc-d-${q.ref}`, q, doneNote(q.at, ago), t.dim,
              pickOf(q, "done", null), null, isSel(q.ref, "done"))), "Nothing closed today")))))
        .when(!loading && wide && Boolean(this.selected), (el) => el.child(detailPanel())))
        .when(this.sheet, (el) => el.child(sheet()));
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
      .on_size_change((size, cx) => { if (size.width !== this.width) { this.width = size.width; cx.notify(); } })
      .on_key_down((e, cx) => {
        const k = e.key, n = Math.max(1, ordered.length);
        if (this.sheet) {
          if (k === "escape") this.closeSheet(cx);
          else if (k === "enter" && e.modifiers.platform) this.submitGoal(cx);
          else return;
          return cx.stop_propagation();
        }
        if (this.sendBack && k === "escape") { this.toggleSendBack({ ref: this.sendBack }, cx); return cx.stop_propagation(); }
        if (this.typing) return;
        if (k === "escape" && this.selected && view === "factory" && this.width >= PANEL_MIN_WIDTH) { this.unselect(cx); return cx.stop_propagation(); }
        if (k === "escape" || (k === "." && e.modifiers.platform)) return this.close(cx);
        if (view === "factory" && k === "n" && e.modifiers.platform && store.space) { this.openSheet(cx); return cx.stop_propagation(); }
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
      .child(h_flex().h(58).flex_none().pl(lights).pr(16).gap(4).items_center()
        .opacity(this.shown ? 1 : 0).transition("opacity", fade)
        .children(ctas)
        .child(div().flex_1())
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
          .when(view === "factory", (el) => el.child(this.width >= PANEL_MIN_WIDTH ? "click a card for details" : "click a card to open").child("⌘N new goal").child("f agents"))
          .child("esc close")));
  }
}
