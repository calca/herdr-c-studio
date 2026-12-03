// A pane's header, for layouts that frame their panes:
//   { "tab": "active", "pane": { "header": { "content": { "mod": "c-studio-pane" } } } }
// Shows the program's icon (the app's program table), the agent's name or
// the terminal's title, the folder, and the agent's status; buttons split, zoom and close
// this pane. Props from the app: { pane, terminal }. Click: focus the pane.

import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, props, run, theme, home, exec, spaces } from "herdr";

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint || /\.svg$/i.test(p.icon) ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

const MOD_TITLES = { "c-studio-launch": "New tab" };

// machine + cwd -> { root: the git repo's top folder ("" when not in a repo),
// at: when it was asked }. Shared by every header; asked again after ROOT_TTL.
const ROOTS = new Map();
const ROOT_TTL = 30000;

const escape = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The session an agent pane runs: the tab's given name, else the agent's title without
// its own name ("Fix login - GitHub Copilot"); null when it would only repeat the program.
// Keep in step with tabName() in kit.js.
function sessionTitle(p, tab) {
  if (!p.program?.agent) return null;
  if (tab?.named) return tab.name;
  const title = p.title?.replace(new RegExp(`\\s+[-–—|]\\s+(GitHub\\s+)?(${escape(p.program.name ?? "")}|Copilot)(\\s+CLI)?$`, "i"), "").trim();
  return title && title !== p.program.name ? title : null;
}

// Inside a repo: "repo/sub/dir"; elsewhere: the path with ~ for home.
function folder(cwd, machine) {
  if (!cwd) return "";
  const root = ROOTS.get(`${machine ?? ""}\u0000${cwd}`)?.root;
  if (root) {
    const name = root.split("/").pop();
    return cwd === root ? name : name + cwd.slice(root.length);
  }
  const h = home();
  return cwd === h ? "~" : cwd.startsWith(h + "/") ? "~" + cwd.slice(h.length) : cwd;
}

export default class Pane extends View {
  init() { this.hovered = false; }

  me() {
    return panes().find((p) => p.pane === props()?.pane);
  }

  button(t, id, icon, command, args) {
    return div()
      .id(id)
      .p(3)
      .rounded(4)
      .hover((s) => s.bg(t.foreground + "14"))
      .on_hover((over, cx) => {
        if (over) this.hoveredButton = id;
        else if (this.hoveredButton === id) this.hoveredButton = null;
        cx.notify();
      })
      .on_click((_e, cx) => {
        cx.stop_propagation();
        run(command, args);
      })
      .child(svg(`mods/c-studio-pane/${icon}.svg`).size(16)
        .text_color(this.hoveredButton === id ? t.foreground : t.muted));
  }

  root(cwd, machine, cx) {
    if (!cwd) return;
    const key = `${machine ?? ""}\u0000${cwd}`, had = ROOTS.get(key);
    if (had && Date.now() - had.at < ROOT_TTL) return;
    ROOTS.set(key, { root: had?.root ?? "", at: Date.now() });
    cx.spawn(async (c) => {
      try {
        const r = await exec("git", ["--no-optional-locks", "rev-parse", "--show-toplevel"], { cwd, on: machine, timeout: 3000 });
        ROOTS.set(key, { root: r.code === 0 ? r.stdout.trim() : "", at: Date.now() });
      } catch {}
      c.notify();
    });
  }

  render(cx) {
    const t = theme();
    const p = this.me();
    if (!p) return div();
    const machine = spaces().find((s) => s.tabs.some((c) => c.id === p.tab))?.machine ?? null;
    this.root(p.cwd, machine, cx);
    const name = p.name || (p.mod && MOD_TITLES[p.mod]) || ((p.program?.agent || p.program?.shell) && p.program.name) || p.title || p.program?.name || "shell";
    const session = p.name ? null : sessionTitle(p, spaces().flatMap((s) => s.tabs).find((c) => c.id === p.tab));
    const pic = icon(p.program, 16, t.dim);
    const st = p.status;
    const pane = p.pane;
    const grip = p.movable !== false && !p.zoomed && panes().filter((q) => q.tab === p.tab).length > 1;
    const others = p.zoomed ? panes().filter((q) => q.tab === p.tab && q.pane !== pane) : [];
    return h_flex()
      .id(`pane-head-${pane}`)
      .size_full()
      .px(10)
      .gap(8)
      .items_center()
      .text_size(13.5)
      .on_hover((hovered, cx) => { this.hovered = hovered; cx.notify(); })
      .on_click(() => run("pane.focus", { pane }))
      .child(h_flex().flex_1().min_w(0).gap(8).items_center()
        .when(Boolean(pic), (el) => el.child(pic))
        .child(div().flex_none().truncate().max_w(160).font_medium().text_color(session ? t.muted : t.foreground).child(name))
        .when(Boolean(session), (el) => el.child(div().flex_none().text_color(t.dim).child("·"))
          .child(div().min_w(0).max_w(360).truncate().font_semibold().text_color(t.foreground).child(session)))
        .child(div().flex_shrink_1().min_w(0).truncate().text_color(t.dim).child(folder(p.cwd, machine)))
        .when(Boolean(p.branch), el => el.child(h_flex().flex_none().gap(4).items_center().text_color(t.dim)
          .child(svg("mods/workspace-chrome/git-branch.svg").size(12)).child(div().max_w(180).truncate().child(p.branch)))))
      // Herdr's pane-drag grip sits at the top center of split tabs: keep that spot clear.
      .when(grip, el => el.child(div().w(64).flex_none()))
      .child(h_flex().when(grip, el => el.flex_1()).when(!grip, el => el.flex_none()).min_w(0).gap(8).items_center().justify_end()
        .when(st === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(14).flex_none().text_color(t.working).spin(1200)))
        .when(st === "blocked", el => el.child(div().flex_none().px(6).h(20).flex().items_center().rounded(5).bg(t.blocked + "26").text_size(11.5).font_semibold().text_color(t.blocked).child("Needs you")))
        .when(st === "done", el => el.child(div().size(7).flex_none().rounded(4).bg(t.done)))
        // Hover: the buttons slide open and fade in; otherwise they take no room.
        .child(h_flex().flex_none().overflow_hidden().justify_end()
          .w(this.hovered ? (this.btnW ?? 94) : 0).transition("width", { duration: 280, easing: "ease-out" })
          .opacity(this.hovered ? 1 : 0).transition("opacity", { duration: 280, easing: "ease-out" })
          .child(h_flex().id(`ph-btns-${pane}`).flex_none().gap(2).items_center()
          .on_size_change((size, cx) => { if (size.width !== this.btnW) { this.btnW = size.width; cx.notify(); } })
          // Zoomed: the other panes are hidden; say so, and click to bring them back.
          .when(others.length > 0, el => el.child(h_flex().id(`ph-hidden-${pane}`).flex_none().h(22).px(8).mr(4).gap(5).items_center().rounded(11)
            .bg(t.dim + "1F").text_size(12).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); run("pane.zoom", { pane }); })
            .children(others.slice(0, 3).map((q) => icon(q.program, 13, t.dim) ?? svg("mods/workspace-chrome/terminal.svg").size(13).flex_none().text_color(t.dim)))
            .when(others.some((q) => q.status === "blocked"), (d) => d.child(div().size(6).rounded(3).bg(t.blocked)))
            .child(`+${others.length} hidden`)))
          .child(this.button(t, `ph-r-${pane}`, "split-right", "pane.split", { direction: "right", pane }))
          .child(this.button(t, `ph-d-${pane}`, "split-down", "pane.split", { direction: "down", pane }))
          .child(this.button(t, `ph-z-${pane}`, p.zoomed ? "unzoom" : "zoom", "pane.zoom", { pane }))
          .child(this.button(t, `ph-x-${pane}`, "close", "pane.close", { pane })))));
  }
}
