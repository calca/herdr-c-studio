// Tasks: a task board (Kanzo first) beside the terminals, to hand tasks to agents and answer them.
// The board itself comes from providers/<name>.js (see providers/index.js); providers.json holds
// their settings and the chosen one is shared("tasks.provider").
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, TextareaState, Textarea, Scrollbar } from "gpui-base";
import { theme, exec, readTextFile, home, appHome, shared, setShared, focused, spaces, layoutOptions } from "herdr";
import { PROVIDERS, pickProvider } from "./providers/index.js";
import { sendToChat, newSession, chatTarget } from "./agent.js";
import { openReusingTab } from "./open-tab.js";

const ICON = (n) => `mods/c-studio-tasks/${n}.svg`;
const CHROME = (n) => `mods/workspace-chrome/${n}.svg`;
const FILTERS = [["all", "All", ICON("list")], ["human", "Human", ICON("user")], ["agents", "Agents", ICON("bot")]];
const RETRY_MS = 10000;
const DESCRIPTION_MAX = 700;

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
    // The project is remembered per tab: switching tab shows that tab's choice (All projects if none).
    try { this.byTab = JSON.parse(localStorage.getItem("projects") ?? "{}") ?? {}; } catch { this.byTab = {}; }
    this.tab = focused()?.tab ?? null;
    this.project = (this.tab && this.byTab[this.tab]) || null;
    this.status = localStorage.getItem("status") || "todo";
    this.filter = localStorage.getItem("filter") || "all";
    this.state = "loading"; this.tasks = []; this.statuses = []; this.projects = [];
    this.seq = 0; this.dirty = false; this.menu = null;
    this.input = TextareaState.new({ placeholder: "Reply…  (cmd+enter sends)" });
    this.input.set_auto_grow(1, 6);
    this.input.on("change", (_e, cx) => { this.draft = this.input.value(); cx.notify(); });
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
        if (this.project && !projects.some((x) => x.id === this.project)) this.pick("project", null, cx);
        if (this.open) await this.loadTask(this.open, seq);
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
      if (seq === this.seq && this.open === id) this.detail = d;
    } catch (e) { if (this.open === id) this.note = String(e.message ?? e); }
  }

  followTab(cx) {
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

  openTask(task, cx) {
    this.note = null; this.menu = null;
    this.open = task.id; this.detail = null; this.draft = ""; this.input.set_value("");
    const seq = this.seq;
    cx.spawn(async (cx) => { await this.loadTask(task.id, seq); cx.notify(); });
    cx.notify();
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

  menuList(t, items, current, onPick) {
    return v_flex().mx(10).mb(6).p(4).rounded(10).bg(t.popover).border_1().border_color(t.border).text_size(12)
      .children(items.map(([id, label], i) => h_flex().id(`tm-${i}`).h(28).px(8).rounded(7).items_center().gap(8).cursor_pointer()
        .when(id === current, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => onPick(id, cx)).child(div().flex_1().truncate().child(label))));
  }

  screen() { return this.settings ? "settings" : this.open ? "task" : "list"; }

  back(cx) { this.settings = false; this.open = null; this.detail = null; this.note = null; this.menu = null; cx.notify(); }

  header(t) {
    const screen = this.screen();
    const board = this.p ? () => openReusingTab(exec, this.p.boardUrl(this.open ? this.detail?.project ?? this.project : this.project, this.open)) : null;
    // Same header as Herdr's bare Files / Changes beside it: 32 px, 12.5 medium, text at 14 px.
    return h_flex().flex_none().h(32).px(10).gap(4).items_center()
      .when(screen !== "list", (e) => e.child(this.button(t, "tasks-back", CHROME("chevron-left"), "Back to the tasks", (cx) => this.back(cx))))
      .child(div().pl(screen === "list" ? 4 : 0).font_medium().text_size(12.5).child(screen === "settings" ? "Settings" : "Tasks"))
      .child(div().flex_1())
      .when(Boolean(board) && screen !== "settings", (e) => e.child(this.button(t, "tasks-board", ICON("external"), "Open the full board", () => board())))
      .child(this.button(t, "tasks-settings", CHROME("settings"), "Settings",
        (cx) => { if (this.settings) this.back(cx); else { this.settings = true; this.menu = null; cx.notify(); } }, { active: this.settings }));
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
    const d = this.detail, task = d ?? this.tasks.find((x) => x.id === this.open), target = chatTarget();
    if (!task) return div().p(14).text_color(t.dim).child("Loading…");
    const text = d?.description ?? "", long = text.length > DESCRIPTION_MAX;
    const canSend = Boolean((this.draft ?? "").trim()) && !this.sending;
    const project = this.projects.find((x) => x.id === task.project)?.name ?? task.project;
    const who = (human) => this.button(t, `tasks-who-${human ? "h" : "a"}`, ICON(human ? "user" : "bot"),
      human ? "Agents skip it: you do it" : "Agents may take it", (cx) => this.setHuman(task, human, cx), { label: human ? "Human" : "Agents", active: task.human === human, grow: true });
    return v_flex().flex_1().min_h(0)
      .child(div().flex_1().min_h(0).relative()
        .child(v_flex().id("tasks-detail").absolute().inset_0().overflow_y_scroll().px(14).pb(10).gap(10).text_size(12)
          .child(v_flex().gap(3)
            .child(div().text_size(11).text_color(t.dim).child(`#${task.id}  ·  ${project}`))
            .child(div().w_full().font_semibold().text_size(14).child(task.title)))
          .child(h_flex().p(2).gap(2).rounded(15).bg(t.raised)
            .children(this.statuses.map((s) => this.button(t, `tasks-to-${s}`, null, `Move to ${s}`, (cx) => this.setStatus(task, s, cx), { label: s, active: task.status === s, grow: true }))))
          .child(h_flex().p(2).gap(2).rounded(15).bg(t.raised).child(who(false)).child(who(true)))
          .when(!d, (e) => e.child(div().text_color(t.dim).child("Loading…")))
          .when(Boolean(text), (e) => e.child(div().w_full().text_color(t.muted).child(long ? text.slice(0, DESCRIPTION_MAX) + "…" : text)))
          .when(long, (e) => e.child(div().id("tasks-more").text_size(11).text_color(t.accent).cursor_pointer().on_click(() => openReusingTab(exec, this.p.boardUrl(task.project, task.id))).child("Read more in the board ↗")))
          .when(Boolean(d?.comments.length), (e) => e.child(div().pt(4).text_size(11).font_medium().text_color(t.dim).child("Comments")))
          .children((d?.comments ?? []).map((c, i) => v_flex().id(`tc-${i}`).gap(3).px(10).py(8).rounded(10).bg(t.raised)
            .child(h_flex().gap(6).text_size(11).text_color(t.dim).child(div().font_medium().text_color(t.muted).child(c.author)).child(ago(c.at)))
            .child(div().w_full().child(c.body)))))
        .child(Scrollbar.vertical("tasks-detail").absolute().inset_0()))
      .child(v_flex().flex_none().px(10).pt(8).pb(10).gap(8).border_t(1).border_color(t.border)
        .child(h_flex().gap(6).items_end()
          .child(div().id("tasks-reply").flex_1().min_w(0).min_h(30).px(9).py(6).flex().items_center().rounded(8).bg(t.raised).border_1().border_color(this.typing ? t.accent : t.border).cursor_text()
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Textarea.new(this.input).w_full().text_size(12).text_color(t.foreground)))
          .child(this.button(t, "tasks-send", ICON("send"), "Comment", (cx) => this.send(cx), { disabled: !canSend })))
        .child(h_flex().gap(6)
          .child(this.button(t, "tasks-chat", ICON("play"), target ? `Paste into ${target} as a draft; you press Enter` : "No agent beside", (cx) => this.act("chat", task, cx), { label: "Chat", disabled: !target, grow: true }))
          .child(this.button(t, "tasks-session", CHROME("plus"), "Start a new session on this task", (cx) => this.act("session", task, cx), { label: "New session", grow: true })))
        .when(Boolean(this.note), (e) => e.child(div().text_size(11).text_color(t.ansi1).child(this.note))));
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
    if (this.state === "loading") return div().p(14).text_color(t.dim).child("Loading…");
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
    return v_flex().id("c-studio-tasks").size_full().min_h(0).rounded(16).overflow_hidden().bg(t.background).text_color(t.foreground).text_size(12.5).track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        if (this.typing) { this.typing = false; this.handle.focus(); }
        else if (this.screen() !== "list") this.back(cx);
        else return;
        cx.stop_propagation(); cx.notify();
      })
      .child(this.header(t))
      .child(this.body(t));
  }
}
