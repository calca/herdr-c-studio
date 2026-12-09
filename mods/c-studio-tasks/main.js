// Tasks: a task board (Kanzo first) beside the terminals, to hand tasks to agents and answer them.
// The board itself comes from providers/<name>.js (see providers/index.js); providers.json holds
// their settings and the chosen one is shared("tasks.provider").
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, TextareaState, Textarea, Scrollbar } from "gpui-base";
import { theme, exec, readTextFile, home, appHome, shared, setShared, focused, spaces, layoutOptions, settings, agents, run, props, closeOverlay } from "herdr";
import { PROVIDERS, pickProvider } from "./providers/index.js";
import { sendToChat, newSession, chatTarget } from "./agent.js";
import { openReusingTab } from "./open-tab.js";
import { FOCUS, focusNews, factorySession, manualActions, MC_STATE } from "./focus.js";
import { childState, goalProgress, reviewAccent } from "./goal.js";
import { DETAILS, cachePut, cacheGet, sections, revealed } from "./skeleton.js";

const ICON = (n) => `mods/c-studio-tasks/${n}.svg`;
const CHROME = (n) => `mods/workspace-chrome/${n}.svg`;
const FILTERS = [["all", "All", ICON("list")], ["human", "Human", ICON("user")], ["agents", "Agents", ICON("bot")]];
const RETRY_MS = 10000;
const DESCRIPTION_MAX = 700;
// Skeleton → content: a 150 ms cross-fade, and a slow breath (one soft opacity step) while waiting.
const REVEAL = { duration: 150, easing: "ease-out" };
const BREATH = { from: 0.6, to: 1, period: 1800 };
// The factory's live sessions (c-studio-factory), and Mission Control's request to open one.
const FACTORY_SESSIONS = "c-studio-factory.sessions";
const MC_GO = "c-studio-mc.go";
// Hosted in Mission Control (a frameless window c-studio-mc opens with props.host "mc"): this copy
// draws the glass panel itself, like Mission Control's own.
const ROLE = { lead: "Lead", worker: "Worker", reviewer: "Reviewer" };

// As c-studio-mc/main.js level(): Settings › Look › Transparency, read from settings.json there.
const LEVEL = { high: ["canvas", "studio-glass"], medium: ["canvas-medium", "glass-medium"], low: ["canvas-low", "glass-low"], off: ["chrome", "surface"] };
function level(t) {
  const v = layoutOptions().transparency ?? settings()?.layouts?.["c-studio"]?.transparency ?? "medium";
  const [canvas, glass] = LEVEL[v] ?? LEVEL.medium;
  return { canvas: t[canvas] ?? t.canvas, glass: t[glass] ?? t.canvas.slice(0, 7) + "5a" };
}

function ago(at) {
  const s = Math.max(0, (Date.now() - Date.parse(at)) / 1000);
  if (!isFinite(s)) return "";
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

export default class Tasks extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.host = props()?.host === "mc" ? "mc" : null;
    // The last focus request acted on, and (in Mission Control) whether the panel has faded in.
    this.focusSeen = 0;
    this.lit = false;
    // The project is remembered per tab: switching tab shows that tab's choice (All projects if none).
    try { this.byTab = JSON.parse(localStorage.getItem("projects") ?? "{}") ?? {}; } catch { this.byTab = {}; }
    this.tab = focused()?.tab ?? null;
    this.project = (this.tab && this.byTab[this.tab]) || null;
    this.status = localStorage.getItem("status") || "todo";
    this.filter = localStorage.getItem("filter") || "all";
    this.state = "loading"; this.tasks = []; this.statuses = []; this.projects = [];
    // The board's statuses and projects as last seen, so a new copy's skeleton is short.
    const seen = shared(DETAILS);
    if (seen?.statuses?.length) { this.statuses = seen.statuses; this.projects = seen.projects ?? []; }
    this.seq = 0; this.dirty = false; this.menu = null;
    this.input = TextareaState.new({ placeholder: "Reply…  (cmd+enter sends)" });
    this.input.set_auto_grow(1, 6);
    this.input.on("change", (_e, cx) => { this.draft = this.input.value(); this.saveMc(); cx.notify(); });
    // Enter breaks the line; cmd+enter sends.
    this.input.on("submit", (e, cx) => { if (e.secondary) this.send(cx); });
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    // One long-lived task lends its cx.sleep to the provider (mods have no setTimeout).
    cx.spawn(async (cx) => {
      this.sleep = (ms) => cx.sleep(ms);
      await this.connect(cx);
      while (!this.closed) await cx.sleep(60000);
    });
    cx.timer.every(500, (cx) => {
      if (layoutOptions().tasks === false) return;
      this.followTab(cx);
      if (this.dirty && this.state === "ok") { this.dirty = false; this.load(cx); }
      else if (this.state === "down" && Date.now() >= this.retryAt) this.load(cx);
    });
    cx.timer.every(80, (cx) => this.followFocus(cx));
    // Mission Control's window resized: this copy takes over the open one in place (same task, goal
    // trail and draft), shows at once without a fade, then closes the old window.
    const r = this.host === "mc" ? props()?.replaces : null;
    this.replaces = Array.isArray(r) ? r : r ? [r] : null;
    const f = this.replaces ? shared(FOCUS) : null;
    if (f?.id != null && f.project) {
      const st = shared(MC_STATE);
      const same = st?.id === f.id;
      this.focusSeen = Number(f.at) || 0; this.project = f.project; this.instant = true;
      this.openTask({ id: same && st.open != null ? st.open : f.id }, cx, same ? st.stack ?? [] : []);
      if (same && st.draft) { this.draft = st.draft; this.input.set_value(st.draft); }
      // What the old copy had loaded shows at once; the board refreshes it behind.
      if (same && st.detail?.id === this.open) {
        Object.assign(this, { detail: st.detail, statuses: st.statuses ?? [], projects: st.projects ?? [], state: "ok" });
        cx.timer.after(16, (c) => this.light(c));
      }
      this.saveMc();
      cx.timer.after(900, (c) => this.light(c, true));
    } else if (this.replaces) { for (const w of this.replaces) closeOverlay(w); this.replaces = null; }
  }

  // Mission Control's panel state, for the copy that replaces it on a resize.
  saveMc() {
    if (this.host !== "mc") return;
    const f = shared(FOCUS);
    if (f) setShared(MC_STATE, { id: f.id, open: this.open, stack: this.stack ?? [], draft: this.draft ?? "",
      detail: this.detail?.id === this.open ? this.detail : null, statuses: this.statuses, projects: this.projects });
  }

  // Mission Control asked for a task (shared FOCUS, see focus.js): that project, that task.
  followFocus(cx) {
    const f = shared(FOCUS);
    if (!f) this.lit = false;
    const news = focusNews(f, this.focusSeen, Date.now());
    if (!news) return;
    this.focusSeen = news.at;
    this.settings = false; this.menu = null;
    if (news.project !== this.project) {
      this.project = news.project;
      // Mission Control's choice is for the moment, not the tab's.
      if (this.host !== "mc") this.rememberProject(news.project);
      if (this.p && this.state !== "none") this.load(cx);
    }
    this.openTask({ id: news.id }, cx);
    // The panel comes in with the board at once; what Kanzo hasn't sent yet is a skeleton.
    if (this.host === "mc" && !this.lit) this.light(cx, true);
  }

  // `force`: now; else once the task is in (a resize copy shows only when it matches the old window).
  light(cx, force = false) {
    if (this.host !== "mc" || this.lit || !shared(FOCUS)) return;
    if (!force && (this.state !== "ok" || !this.detail)) return;
    this.lit = true; cx.notify();
    if (this.replaces) { for (const w of this.replaces) closeOverlay(w); this.replaces = null; }
    // Shown at once; the transitions come back for the way out.
    if (this.instant) cx.timer.after(60, (c) => { this.instant = false; c.notify(); });
  }

  // Mission Control closes the window (after this fade) once the request is cleared.
  closePanel(cx) { setShared(FOCUS, null); this.typing = false; cx.notify(); }

  // The task's factory session: Mission Control goes there itself (its fade, its way back).
  openSession(ses) {
    if (this.host === "mc") return setShared(MC_GO, { terminal: ses.terminal, at: Date.now() });
    const a = agents().find((x) => x.address === ses.terminal);
    if (!a) return;
    run("space.select", { id: a.space });
    run("tab.select", { id: a.tab });
  }

  async close() { this.closed = true; this.stopWatch?.(); }

  async connect(cx) {
    let config = {};
    try { config = JSON.parse(await readTextFile(`${appHome()}/mods/c-studio-tasks/providers.json`) ?? "{}"); } catch { config = {}; }
    this.config = config;
    this.name = pickProvider(shared("tasks.provider"), config);
    this.stopWatch?.();
    this.p = this.name ? PROVIDERS[this.name].create(config[this.name], { exec, readTextFile, home: home(), sleep: this.sleep }) : null;
    this.stopWatch = this.p?.watch(() => { this.dirty = true; });
    this.load(cx);
  }

  choose(name, cx) {
    this.menu = null;
    if (name === this.name) return cx.notify();
    setShared("tasks.provider", name);
    this.project = null; this.open = null; this.state = "loading";
    cx.spawn((cx) => this.connect(cx));
    cx.notify();
  }

  load(cx) {
    const seq = ++this.seq, p = this.p;
    cx.spawn(async (cx) => {
      if (!p) { this.state = "none"; return cx.notify(); }
      if (!(await p.available())) {
        if (seq === this.seq) { this.state = "down"; this.error = null; this.retryAt = Date.now() + RETRY_MS; cx.notify(); }
        return;
      }
      try {
        const [statuses, projects, tasks] = await Promise.all([p.statuses(), p.projects(), p.tasks(this.project, this.status)]);
        if (seq !== this.seq) return;
        Object.assign(this, { statuses, projects, tasks, state: "ok", error: null });
        setShared(DETAILS, { ...(shared(DETAILS) ?? {}), statuses, projects });
        if (this.project && !projects.some((x) => x.id === this.project)) this.pick("project", null, cx);
        this.settle(cx);
        if (this.open) { await this.loadTask(this.open, seq); this.settle(cx); this.light(cx); }
      } catch (e) {
        // Answering but failing (a restart, an older board): retry like a board that is down.
        if (seq === this.seq) { this.error = String(e.message ?? e); if (this.state !== "ok") { this.state = "down"; this.retryAt = Date.now() + RETRY_MS; } }
      }
      cx.notify();
    });
  }

  async loadTask(id, seq = this.seq) {
    try {
      const d = await this.p.task(id);
      // A goal lists its tasks (the factory tags them g<id>).
      if (d.goal && this.p.children) d.children = await this.p.children(d.project, d.id);
      if (seq === this.seq && this.open === id) { this.detail = d; this.saveMc(); }
      setShared(DETAILS, cachePut(shared(DETAILS), d.ref ?? `${d.project}#${d.id}`, d));
    } catch (e) { if (this.open === id) this.note = String(e.message ?? e); }
  }

  followTab(cx) {
    if (this.host === "mc") return;
    const tab = focused()?.tab ?? null;
    if (!tab || tab === this.tab) return;
    this.tab = tab;
    const want = this.byTab[tab] || null;
    if (want === this.project) return;
    this.project = want; this.open = null; this.detail = null; this.menu = null;
    // Also while loading: the seq guard drops the answer for the old project.
    if (this.state !== "none") this.load(cx);
    cx.notify();
  }

  rememberProject(value) {
    if (!this.tab) return;
    const open = new Set(spaces().flatMap((s) => s.tabs.map((t) => t.id)));
    for (const id of Object.keys(this.byTab)) if (!open.has(id)) delete this.byTab[id];
    if (value) this.byTab[this.tab] = value; else delete this.byTab[this.tab];
    localStorage.setItem("projects", JSON.stringify(this.byTab));
  }

  pick(key, value, cx) {
    this[key] = value; this.menu = null;
    if (key === "project") this.rememberProject(value);
    else if (value) localStorage.setItem(key, value); else localStorage.removeItem(key);
    if (key !== "filter") { this.open = null; this.load(cx); }
    cx.notify();
  }

  // `stack`: the goals opened before this task (‹ walks back through them); a fresh open starts empty.
  openTask(task, cx, stack = []) {
    this.note = null; this.menu = null; this.stack = stack;
    // A goal's row already knows its title: show it while the task loads.
    this.stub = task.title ? task : null;
    this.open = task.id; this.draft = ""; this.input.set_value("");
    // Seen lately: shown at once (no skeleton) and refreshed behind.
    const project = task.project ?? this.project;
    this.detail = project ? cacheGet(shared(DETAILS), `${project}#${task.id}`) : null;
    this.reveal = null; this.known = this.parts();
    this.saveMc();
    const seq = this.seq;
    // Before the board answers, load() reads the open task itself.
    if (this.p) cx.spawn(async (cx) => { await this.loadTask(task.id, seq); this.settle(cx); this.light(cx); cx.notify(); });
    cx.notify();
  }

  // The open task as far as it is known: its detail, its board row, a goal's child row, or just its id.
  current() {
    return this.detail ?? this.tasks.find((x) => x.id === this.open) ?? this.stub ?? (this.open != null ? { id: this.open, project: this.project } : null);
  }

  parts() { return sections(this.current(), this.statuses, this.detail); }

  // Something arrived: the parts that were a skeleton cross-fade in (one frame at 0, then 150 ms to 1).
  settle(cx) {
    if (this.open == null) return;
    const now = this.parts(), keys = revealed(this.known, now);
    this.known = now;
    if (!keys.length) return;
    const r = (this.reveal = { keys: new Set([...(this.reveal?.keys ?? []), ...keys]), on: false });
    cx.notify();
    cx.timer.after(16, (c) => { if (this.reveal === r) { r.on = true; c.notify(); } });
    cx.timer.after(REVEAL.duration + 60, (c) => { if (this.reveal === r) { this.reveal = null; c.notify(); } });
  }

  // A part that has just arrived cross-fades with its skeleton, laid on top; otherwise it is simply there.
  part(key, known, real, skeleton) {
    const r = this.reveal;
    if (!known) return skeleton();
    if (!r?.keys.has(key)) return real();
    return div().id(`tasks-${key}-swap`).relative()
      .child(real().opacity(r.on ? 1 : 0).transition("opacity", REVEAL))
      .child(div().id(`tasks-${key}-skel`).absolute().top(0).left(0).right(0).opacity(r.on ? 0 : 1).transition("opacity", REVEAL).child(skeleton()));
  }

  // A skeleton line: the height of a line of `size` text, a soft bar of width `w` in it.
  bar(t, size, w) {
    return h_flex().w_full().items_center().text_size(size).child(div().w(0).overflow_hidden().child("\u00a0"))
      .child(div().w(w).h(Math.round(size * 0.7)).rounded(4).bg(t.foreground + "12"));
  }

  // The body while the task loads: three lines of description and two comments.
  skeletonBody(t) {
    const comment = (w) => v_flex().gap(3).px(10).py(8).rounded(10).bg(t.raised).child(this.bar(t, 11, 72)).child(this.bar(t, 12, w));
    return v_flex().gap(10).loop("opacity", BREATH)
      .child(v_flex().child(this.bar(t, 12, "100%")).child(this.bar(t, 12, "86%")).child(this.bar(t, 12, "52%")))
      .child(comment("90%")).child(comment("64%"));
  }

  send(cx) {
    const text = (this.draft ?? "").trim(), id = this.open;
    if (!text || !id || this.sending) return;
    this.sending = true; this.note = null;
    cx.spawn(async (cx) => {
      try {
        await this.p.comment(id, text);
        if (this.open === id) { this.draft = ""; this.input.set_value(""); await this.loadTask(id); }
      } catch (e) { this.note = `Not sent: ${e.message ?? e}`; }
      finally { this.sending = false; cx.notify(); }
    });
    cx.notify();
  }

  // Optimistic: the switch moves at once and goes back if the provider refuses.
  setHuman(task, human, cx) {
    if (task.human === human) return;
    const was = task.human, set = (v) => { if (this.detail?.id === task.id) this.detail.human = v; const x = this.tasks.find((y) => y.id === task.id); if (x) x.human = v; };
    set(human); this.note = null;
    cx.spawn(async (cx) => {
      try { await this.p.setHuman(task.id, human); }
      catch (e) { set(was); this.note = `Not changed: ${e.message ?? e}`; }
      cx.notify();
    });
    cx.notify();
  }

  setStatus(task, status, cx) {
    if (task.status === status) return;
    const was = task.status, set = (v) => { if (this.detail?.id === task.id) this.detail.status = v; const x = this.tasks.find((y) => y.id === task.id); if (x) x.status = v; };
    set(status); this.note = null;
    cx.spawn(async (cx) => {
      try { await this.p.setStatus(task.id, status); }
      catch (e) { set(was); this.note = `Not moved: ${e.message ?? e}`; }
      cx.notify();
    });
    cx.notify();
  }

  act(kind, task, cx) {
    this.note = null;
    cx.spawn(async (cx) => {
      try {
        if (kind === "chat") await sendToChat(this.p.prompt(task), (ms) => cx.sleep(ms));
        else if (!(await newSession(this.p.prompt(task), (ms) => cx.sleep(ms)))) this.note = "No agent beside: opened a terminal, nothing typed";
      } catch (e) { this.note = String(e.message ?? e); }
      cx.notify();
    });
  }

  // ---- view ----

  button(t, id, icon, tip, onClick, { label, active, disabled, grow } = {}) {
    return h_flex().id(id).h(26).px(label ? 9 : 0).when(!label, (e) => e.w(26)).justify_center().gap(6).items_center().rounded(13)
      .when(Boolean(grow), (e) => e.flex_1().min_w(0)).when(!grow, (e) => e.flex_none())
      .text_size(11.5).text_color(disabled ? t.dim : active ? t.foreground : t.muted)
      .when(Boolean(active), (e) => e.bg(t.selected))
      .when(!disabled, (e) => e.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => onClick(cx)))
      .tooltip(tip)
      .when(Boolean(icon), (e) => e.child(svg(icon).size(13).flex_none().text_color(disabled ? t.dim : active ? t.foreground : t.muted)))
      .when(Boolean(label), (e) => e.child(div().truncate().child(label)));
  }

  // A footer action: quiet, icon and label centred, sharing the row.
  action(t, id, icon, label, tip, onClick, disabled = false) {
    return h_flex().id(id).flex_1().min_w(0).h(30).px(12).gap(6).justify_center().items_center().rounded(8)
      .bg(t.foreground + "0d").text_size(12).font_medium().text_color(disabled ? t.dim : t.foreground).tooltip(tip)
      .when(!disabled, (e) => e.cursor_pointer().hover((s) => s.bg(t.foreground + "17")).on_click((_e, cx) => onClick(cx)))
      .child(svg(icon).size(13).flex_none().text_color(disabled ? t.dim : t.muted))
      .child(div().truncate().child(label));
  }

  menuList(t, items, current, onPick) {
    return v_flex().mx(10).mb(6).p(4).rounded(10).bg(t.popover).border_1().border_color(t.border).text_size(12)
      .children(items.map(([id, label], i) => h_flex().id(`tm-${i}`).h(28).px(8).rounded(7).items_center().gap(8).cursor_pointer()
        .when(id === current, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => onPick(id, cx)).child(div().flex_1().truncate().child(label))));
  }

  screen() { return this.settings ? "settings" : this.open ? "task" : "list"; }

  // In Mission Control a task is the whole panel: back from it closes the panel, back from Settings returns to it.
  // From a goal's task, back to the goal (both hosts).
  back(cx) {
    if (!this.settings && this.stack?.length) return this.openTask({ id: this.stack.at(-1) }, cx, this.stack.slice(0, -1));
    if (this.host === "mc" && !this.settings) return this.closePanel(cx);
    this.settings = false; this.note = null; this.menu = null;
    if (this.host !== "mc") { this.open = null; this.detail = null; }
    cx.notify();
  }

  header(t) {
    const screen = this.screen(), mc = this.host === "mc", up = screen === "task" && Boolean(this.stack?.length);
    const board = this.p ? () => openReusingTab(exec, this.p.boardUrl(this.open ? this.detail?.project ?? this.project : this.project, this.open)) : null;
    // Same header as Herdr's bare Files / Changes beside it: 32 px, 12.5 medium, text at 14 px.
    return h_flex().flex_none().h(32).px(10).gap(4).items_center()
      .when(screen === "settings" || (screen !== "list" && (!mc || up)), (e) => e.child(this.button(t, "tasks-back", CHROME("chevron-left"),
        up ? "Back to the goal" : screen === "settings" && this.open ? "Back to the task" : "Back to the tasks", (cx) => this.back(cx))))
      .child(div().pl(screen === "list" ? 4 : 0).font_medium().text_size(12.5).child(screen === "settings" ? "Settings" : "Tasks"))
      .child(div().flex_1())
      .when(Boolean(board) && screen !== "settings", (e) => e.child(this.button(t, "tasks-board", ICON("external"), "Open the full board", () => board())))
      .child(this.button(t, "tasks-settings", CHROME("settings"), "Settings",
        (cx) => { if (this.settings) this.back(cx); else { this.settings = true; this.menu = null; cx.notify(); } }, { active: this.settings }))
      .when(mc, (e) => e.child(this.button(t, "tasks-close", CHROME("x"), "Close  esc", (cx) => this.closePanel(cx))));
  }

  filters(t) {
    const projectName = this.projects.find((x) => x.id === this.project)?.name ?? "All projects";
    return v_flex().flex_none()
      .child(h_flex().px(10).pb(6).gap(4).items_center()
        .child(h_flex().id("tasks-project").flex_1().min_w(0).h(26).px(9).gap(6).items_center().rounded(13).cursor_pointer().bg(this.menu === "project" ? t.selected : t.raised)
          .hover((s) => s.bg(t.hover)).on_click((_e, cx) => { this.menu = this.menu === "project" ? null : "project"; cx.notify(); })
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).child(projectName))
          .child(svg(CHROME("chevron-down")).size(12).flex_none().text_color(t.muted)))
        .children(FILTERS.map(([id, label, icon]) => this.button(t, `tasks-f-${id}`, icon, `${label} tasks`, (cx) => this.pick("filter", id, cx), { active: this.filter === id }))))
      .when(this.menu === "project", (e) => e.child(this.menuList(t, [[null, "All projects"], ...this.projects.map((x) => [x.id, x.name])], this.project, (id, cx) => this.pick("project", id, cx))))
      .child(h_flex().px(10).pb(8).gap(4).items_center().border_b(1).border_color(t.border)
        .children(this.statuses.map((s) => this.button(t, `tasks-s-${s}`, null, `Show ${s}`, (cx) => this.pick("status", s, cx), { label: s, active: this.status === s, grow: true }))));
  }

  // Two lines, edges in line with the header: the title, then priority, #id and (with every project shown) the project.
  row(t, task) {
    const pc = [t.ansi1, t.blocked, null, t.dim][task.priority] ?? null;
    const project = this.project ? null : this.projects.find((x) => x.id === task.project)?.name ?? task.project;
    return h_flex().id(`task-${task.id}`).px(9).py(6).gap(10).items_center().rounded(8).cursor_pointer()
      .hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.openTask(task, cx))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().truncate().child(task.title))
        .child(h_flex().gap(6).items_center().min_w(0).text_size(11).text_color(t.dim)
          .when(Boolean(pc), (e) => e.child(div().size(6).rounded(3).flex_none().bg(pc)))
          .child(div().flex_1().min_w(0).truncate().child(`#${task.id}` + (project ? `  ·  ${project}` : "")))))
      .child(h_flex().flex_none().gap(8).items_center()
        .when(task.comments > 0, (e) => e.child(h_flex().gap(3).items_center().text_size(11).text_color(t.dim)
          .child(svg(ICON("message")).size(11).text_color(t.dim)).child(String(task.comments))))
        .child(svg(ICON(task.human ? "user" : "bot")).size(13).text_color(task.human ? t.accent : t.dim)));
  }

  list(t) {
    const list = this.tasks.filter((x) => this.filter === "all" || (this.filter === "human") === x.human);
    return v_flex().flex_1().min_h(0)
      .child(this.filters(t))
      .child(div().flex_1().min_h(0).relative()
        .child(v_flex().id("tasks-list").absolute().inset_0().overflow_y_scroll().px(10).py(6).gap(1)
          .when(Boolean(this.error), (e) => e.child(div().p(8).text_size(11).text_color(t.ansi1).child(this.error)))
          .when(!list.length, (e) => e.child(div().p(8).text_color(t.dim).child(`No ${this.filter === "all" ? "" : this.filter + " "}tasks in ${this.status}`)))
          .children(list.map((x) => this.row(t, x))))
        .child(Scrollbar.vertical("tasks-list").absolute().inset_0()));
  }

  taskView(t) {
    const d = this.detail, task = this.current(), target = chatTarget(), known = this.parts();
    const text = d?.description ?? "", long = text.length > DESCRIPTION_MAX;
    const canSend = Boolean((this.draft ?? "").trim()) && !this.sending;
    const project = this.projects.find((x) => x.id === task.project)?.name ?? task.project;
    const ses = factorySession(shared(FACTORY_SESSIONS), new Set(agents().map((a) => a.address)), task.project, task.id);
    const who = (human) => this.button(t, `tasks-who-${human ? "h" : "a"}`, ICON(human ? "user" : "bot"),
      human ? "Agents skip it: you do it" : "Agents may take it", (cx) => this.setHuman(task, human, cx), { label: human ? "Human" : "Agents", active: task.human === human, grow: true });
    return v_flex().flex_1().min_h(0)
      .child(div().flex_1().min_h(0).relative()
        .child(v_flex().id("tasks-detail").absolute().inset_0().overflow_y_scroll().px(14).pb(10).gap(10).text_size(12)
          // Each part is real once known, else a skeleton of the same height (see skeleton.js).
          .child(this.part("head", known.head, () => v_flex().id("tasks-head").gap(3)
              .child(div().text_size(11).text_color(t.dim).child(`#${task.id}  ·  ${project}`))
              .child(div().w_full().font_semibold().text_size(14).child(task.title)),
            () => v_flex().gap(3).loop("opacity", BREATH).child(this.bar(t, 11, 96)).child(div().font_semibold().child(this.bar(t, 14, "62%")))))
          .child(this.part("controls", known.controls, () => v_flex().id("tasks-controls").gap(10)
              .child(h_flex().p(2).gap(2).rounded(15).bg(t.raised)
                .children(this.statuses.map((s) => this.button(t, `tasks-to-${s}`, null, `Move to ${s}`, (cx) => this.setStatus(task, s, cx), { label: s, active: task.status === s, grow: true }))))
              .child(h_flex().p(2).gap(2).rounded(15).bg(t.raised).child(who(false)).child(who(true))),
            () => v_flex().gap(10).child(div().h(30).rounded(15).bg(t.raised)).child(div().h(30).rounded(15).bg(t.raised))))
          .child(this.part("body", Boolean(d), () => v_flex().id("tasks-body").gap(10)
              .when(Boolean(text), (e) => e.child(div().w_full().text_color(t.muted).child(long ? text.slice(0, DESCRIPTION_MAX) + "…" : text)))
              .when(long, (e) => e.child(div().id("tasks-more").text_size(11).text_color(t.accent).cursor_pointer().on_click(() => openReusingTab(exec, this.p.boardUrl(task.project, task.id))).child("Read more in the board ↗")))
              .when(Boolean(d.children?.length), (e) => e.child(this.goalTasks(t, d)))
              .when(Boolean(d.comments.length), (e) => e.child(div().pt(4).text_size(11).font_medium().text_color(t.dim).child("Comments")))
              .children(d.comments.map((c, i) => v_flex().id(`tc-${i}`).gap(3).px(10).py(8).rounded(10).bg(t.raised)
                .child(h_flex().gap(6).text_size(11).text_color(t.dim).child(div().font_medium().text_color(t.muted).child(c.author)).child(ago(c.at)))
                .child(div().w_full().child(c.body)))),
            () => this.skeletonBody(t))))
        .child(Scrollbar.vertical("tasks-detail").absolute().inset_0()))
      // One 30 px, 8 px-radius family: the factory's session, the reply and its send, the actions.
      // Send is the only filled control, and only with something to send.
      .child(v_flex().flex_none().px(10).pt(10).pb(10).gap(8).border_t(1).border_color(t.border)
        // The factory is at work on it: who, and a way into their session, in one control.
        .when(Boolean(ses), (e) => e.child(h_flex().id("tasks-factory-session").h(30).pl(10).pr(8).gap(8).items_center().rounded(8)
          .bg(t.foreground + "0d").cursor_pointer().hover((s) => s.bg(t.foreground + "17"))
          .tooltip("Go to the agent's session").on_click(() => this.openSession(ses))
          .child(svg(CHROME("spinner")).size(12).flex_none().text_color(t.working ?? t.accent).spin(1200))
          .child(div().flex_1().min_w(0).truncate().text_size(12).font_medium().child(`${ROLE[ses.role] ?? "Agent"} at work`))
          .child(div().flex_none().text_size(12).text_color(t.muted).child("Open session"))
          .child(svg(CHROME("chevron-right")).size(12).flex_none().text_color(t.muted))))
        .child(h_flex().gap(6).items_end()
          .child(div().id("tasks-reply").flex_1().min_w(0).min_h(30).px(9).py(6).flex().items_center().rounded(8).bg(t.raised).border_1().border_color(this.typing ? t.accent : t.border).cursor_text()
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Textarea.new(this.input).w_full().text_size(12).text_color(t.foreground)))
          .child(h_flex().id("tasks-send").size(30).flex_none().justify_center().items_center().rounded(8).tooltip("Comment  ⌘↵")
            .bg(canSend ? t.accent : t.foreground + "0d")
            .when(canSend, (e) => e.cursor_pointer().hover((s) => s.opacity(0.85)).on_click((_e, cx) => this.send(cx)))
            .child(svg(ICON("send")).size(13).text_color(canSend ? t.accent_foreground : t.dim))))
        // The factory runs Mission Control's tasks and any task it is at work on: no manual Chat / New session there.
        .when(manualActions(this.host, ses), (e) => e.child(h_flex().gap(6)
          .child(this.action(t, "tasks-chat", ICON("play"), "Chat", target ? `Paste into ${target} as a draft; you press Enter` : "No agent beside", (cx) => this.act("chat", task, cx), !target))
          .child(this.action(t, "tasks-session", CHROME("plus"), "New session", "Start a new session on this task", (cx) => this.act("session", task, cx)))))
        .when(Boolean(this.note), (e) => e.child(div().px(2).text_size(11).text_color(t.ansi1).child(this.note))));
  }

  // A goal's tasks: Mission Control's marks (pulsing Needs you, spinner, accent Review, done dot, Queue ring),
  // the title, #id and a short word; a click opens the task here, ‹ comes back.
  goalTasks(t, d) {
    const review = reviewAccent(shared("c-studio-factory"), spaces(), shared("space.colors"), d.project, t);
    const mark = (m) => m === "working" ? svg(CHROME("spinner")).size(11).flex_none().text_color(t.working ?? t.accent).spin(1200)
      : m === "queue" ? div().size(7).rounded(4).flex_none().border(1.5).border_color(t.muted)
      : div().size(7).rounded(4).flex_none().bg(m === "blocked" ? t.blocked : m === "review" ? review : t.done)
        .when(m === "blocked", (x) => x.loop("opacity", { from: 0.35, to: 1, period: 1400 }));
    return v_flex().gap(1)
      .child(h_flex().pt(4).pb(3).gap(6).items_center().text_size(11)
        .child(div().font_medium().text_color(t.dim).child("Tasks"))
        .child(div().text_color(t.dim).child(goalProgress(d.children))))
      .children(d.children.map((c) => {
        const s = childState(c);
        return h_flex().id(`tasks-child-${c.id}`).mx(-6).px(6).h(28).gap(8).items_center().rounded(8).cursor_pointer()
          .hover((x) => x.bg(t.hover)).on_click((_e, cx) => this.openTask(c, cx, [...(this.stack ?? []), d.id]))
          .child(h_flex().w(11).flex_none().justify_center().child(mark(s.mark)))
          .child(div().flex_1().min_w(0).truncate().text_color(s.mark === "done" ? t.muted : t.foreground).child(c.title))
          .child(div().flex_none().text_size(11).text_color(t.dim).child(`#${c.id}`))
          .child(div().flex_none().max_w(90).truncate().text_size(11).text_color(s.mark === "blocked" ? t.blocked : t.dim).child(s.word));
      }));
  }

  settingsView(t) {
    const names = Object.keys(this.config ?? {}).filter((k) => k in PROVIDERS);
    const section = (title) => div().pt(6).text_size(11).font_medium().text_color(t.dim).child(title);
    return v_flex().flex_1().min_h(0).px(14).pb(12).gap(8).text_size(12)
      .child(section("Provider"))
      .child(v_flex().p(4).gap(2).rounded(10).bg(t.raised)
        .children(names.map((k) => h_flex().id(`tasks-p-${k}`).h(32).px(8).gap(8).items_center().rounded(7).cursor_pointer()
          .when(k === this.name, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.choose(k, cx))
          .child(div().flex_1().truncate().child(k === this.name ? this.p?.name ?? k : k[0].toUpperCase() + k.slice(1)))
          .when(k === this.name, (e) => e.child(div().text_size(11).text_color(this.state === "down" ? t.ansi1 : t.dim).child(this.p?.url ?? ""))))))
      .when(!names.length, (e) => e.child(div().text_color(t.dim).child("No task provider in providers.json")))
      .child(div().text_size(11).text_color(t.dim).child("Providers and their settings live in mods/c-studio-tasks/providers.json."));
  }

  body(t) {
    if (this.settings) return this.settingsView(t);
    if (this.state === "none") return div().p(14).text_color(t.dim).child("No task provider: pick one in Settings");
    if (this.state === "loading") return this.open != null ? this.taskView(t)
      : v_flex().px(10).pt(4).gap(2).loop("opacity", BREATH).children([78, 62, 84, 55, 70].map((w) =>
        v_flex().px(9).py(6).gap(2).child(this.bar(t, 12.5, `${w}%`)).child(this.bar(t, 11, 48))));
    if (this.state === "down") {
      return v_flex().p(14).gap(10).text_color(t.dim)
        .child(div().child(`${this.p?.name ?? this.name} is not answering at ${this.p?.url ?? "?"}`))
        .when(Boolean(this.error), (e) => e.child(div().text_size(11).text_color(t.ansi1).child(this.error)))
        .when(Boolean(this.p?.start), (e) => e.child(h_flex().child(this.button(t, "tasks-start", ICON("play"), "Start it in the background",
          (cx) => cx.spawn(async (cx) => { await this.p.start(); await cx.sleep(800); this.load(cx); }), { label: `Start ${this.p.name}` }))));
    }
    return this.open ? this.taskView(t) : this.list(t);
  }

  render() {
    const t = theme();
    const view = v_flex().id("c-studio-tasks").size_full().min_h(0).rounded(16).overflow_hidden().bg(t.background).text_color(t.foreground).text_size(12.5).track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        if (this.typing) { this.typing = false; this.handle.focus(); }
        else if (this.screen() !== "list") this.back(cx);
        else return;
        cx.stop_propagation(); cx.notify();
      })
      .child(this.header(t))
      .child(this.body(t));
    if (this.host !== "mc") return view;
    // Mission Control's glass panel. It arrives as the board eases aside: a fade and a 16 px slide in
    // 240 ms, out in 180 ms. Every press stops here, so the window never drags.
    const on = this.lit && Boolean(shared(FOCUS)), ease = { duration: on ? 240 : 180, easing: "ease-out" }, soft = !(on && this.instant);
    return div().id("c-studio-tasks-mc").size_full().relative().overflow_hidden()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(v_flex().id("c-studio-tasks-panel").absolute().top(0).bottom(0).w_full().left(on ? 0 : 16).rounded(16).bg(level(t).glass)
        .opacity(on ? 1 : 0).when(soft, (e) => e.transition("opacity", ease).transition("left", ease))
        .child(view));
  }
}
