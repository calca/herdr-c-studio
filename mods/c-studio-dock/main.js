import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { spaces, agents, panes, theme, run, props, placement, shared, setShared, nextCommand, keys, layout, openOverlay, layoutOptions, settings } from "herdr";
import { glass, SIDEBAR, dockWidth, find, pinDock, tabName, newTerminal, spaceColor, closeTab, moveTab, setSpaceColor, MARK, SPACE_COLORS, programIcon, isPinned, reorderTab } from "./kit.js";
import { FILTER, filterMode, tabShown } from "./filter.js";

// Settings › Look › Transparency (c-studio's option; read from settings.json outside that layout).
const LEVEL = { high: ["canvas", "studio-glass"], medium: ["canvas-medium", "glass-medium"], low: ["canvas-low", "glass-low"], off: ["chrome", "surface"] };
function level(t) {
  const v = layoutOptions().transparency ?? settings()?.layouts?.["c-studio"]?.transparency ?? "medium";
  const [canvas, glass] = LEVEL[v] ?? LEVEL.medium;
  return { canvas: t[canvas] ?? t.canvas, glass: t[glass] ?? t.canvas.slice(0, 7) + "5a" };
}


const FOLDED = "dock.folded";

const initial = (name) => (name || "?").trim().charAt(0).toUpperCase();

function ago(ms) {
  if (!ms) return "";
  const m = Math.max(0, Math.floor((Date.now() - ms) / 60000));
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

const STATUS = {
  working: { label: "Working", key: "working" },
  blocked: { label: "Needs you", key: "blocked" },
  done: { label: "Ready", key: "done" },
  idle: { label: "Idle", key: "dim" },
};

export default class StudioDock extends View {
  init(_props, cx) {
    this.hover = null;
    this.docked = Boolean(props()?.docked);
    cx.timer.every(20000, (c) => c.notify());
    if (!this.docked) {
      this.apply(shared("dock.pinned") === true);
      cx.spawn(async (c) => {
        for (;;) {
          const cmd = await nextCommand();
          if (cmd === "toggle") this.setPinned(shared("dock.pinned") !== true);
          if (cmd === "filter") this.setFilter(filterMode(shared(FILTER)) === "active" ? "all" : "active");
          c.notify();
        }
      });
    }
  }

  // Reapplies the saved state on load; a dock folded for the panel stays marked so it comes back with it.
  apply(pinned) {
    const yielded = shared("c-studio.dock-yielded") === true;
    pinDock(pinned);
    if (yielded && !pinned) setShared("c-studio.dock-yielded", true);
  }

  // The edge between dock and terminals is draggable (Herdr's own resize):
  // pinned, the new width is kept; dragged narrow it folds; dragged open from
  // the folded strip it pins at that width.
  followEdge(pinned, cx) {
    const px = find(layout(), "sidebar")?.size?.px;
    if (!pinned || !px || px === this.edge) return;
    this.edge = px;
    // Settle once the drag stops: writing shared state every frame makes it stutter.
    const tok = this.edgeTok = (this.edgeTok ?? 0) + 1;
    cx.timer.after(250, () => {
      if (tok !== this.edgeTok) return;
      const want = pinned ? dockWidth() : SIDEBAR.peek;
      if (px === want) return;
      if (pinned && px < SIDEBAR.min - 40) return pinDock(false);
      if (!pinned && px > SIDEBAR.peek + 60) { setShared("dock.width", px); return pinDock(true); }
      if (pinned) setShared("dock.width", Math.min(SIDEBAR.max, Math.max(SIDEBAR.min, px)));
      if (px < SIDEBAR.min || px > SIDEBAR.max || !pinned) run("layout.resize", { id: "sidebar", px: pinned ? dockWidth() : SIDEBAR.peek });
    });
  }

  // Folded spaces hide their tab rows; remembered across copies and restarts.
  toggleFold(id) {
    const now = (shared(FOLDED) ?? []).filter((x) => spaces().some((s) => s.id === x));
    setShared(FOLDED, now.includes(id) ? now.filter((x) => x !== id) : [...now, id]);
  }

  setPinned(v) {
    pinDock(v);
  }

  setFilter(mode) {
    setShared(FILTER, filterMode(mode));
  }

  // "All | Active" in the SPACES head: small and quiet, like the native segmented controls.
  filterControl(t, mode) {
    return h_flex().id("dock-filter").flex_none().h(20).p(2).gap(2).items_center().rounded(10).bg(t.foreground + "0d")
      .children([["all", "All"], ["active", "Active"]].map(([id, label]) => {
        const on = mode === id;
        return div().id(`dock-filter-${id}`).h_full().px(6).flex().items_center().rounded(8).text_size(11)
          .when(on, (d) => d.bg(t.foreground + "14").font_medium().text_color(t.foreground))
          .when(!on, (d) => d.text_color(t.muted).cursor_pointer().hover((h) => h.text_color(t.foreground))
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => { cx.stop_propagation(); this.setFilter(id); cx.notify(); }))
          .child(label);
      }));
  }

  shortcut(index) {
    const k = keys().find((x) => x.section === "global" && x.action === `space.select:${index}`);
    if (!k) return "";
    return k.keys.split("-").map((p) => ({ ctrl: "⌃", cmd: "⌘", shift: "⇧", alt: "⌥" }[p] ?? p.toUpperCase())).join("");
  }

  // Same box for spinner and dot, so a tab starting to work doesn't shift its row.
  dot(t, status, size = 8) {
    const box = div().size(size + 4).flex_none().flex().items_center().justify_center();
    if (status === "working") return box.child(svg("mods/workspace-chrome/spinner.svg").size(size + 4).text_color(t.working).spin(1200));
    if (status === "blocked") return box.child(div().size(size).rounded(size / 2).bg(t.blocked).loop("opacity", { from: 0.35, to: 1, period: 1400 }));
    if (status === "done") return box.child(div().size(size).rounded(size / 2).bg(t.done));
    return box;
  }

  iconButton(t, id, glyph, action) {
    return div().id(id).size(22).flex_none().flex().items_center().justify_center().rounded(7)
      .text_size(14).text_color(t.dim).hover((x) => x.bg(t.foreground + "14").text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); action(); })
      .child(glyph);
  }

  // The tab being dragged, under the pointer: light, a little see-through.
  ghost(t) {
    const d = this.drag;
    const tab = spaces().flatMap((x) => x.tabs).find((x) => x.id === d.tab);
    if (!tab) return div();
    const { name, program } = tabName(tab);
    return h_flex().absolute().left(this.pointer.x - d.grab.x).top(this.pointer.y - d.grab.y).w(d.width).h(38).px(10).gap(8)
      .items_center().rounded(8).bg(glass(t, 0.85)).border(1).border_color(t.foreground + "14").shadow_lg().opacity(0.9)
      .child(this.dot(t, tab.status, 6))
      .when(Boolean(program?.icon), (el) => el.child(programIcon(program, 15, t.foreground)))
      .child(div().flex_1().min_w(0).truncate().text_size(13.5).text_color(t.foreground).child(name));
  }

  render(cx) {
    const t = theme();
    const pinned = shared("dock.pinned") === true;
    if (!this.docked) this.followEdge(pinned, cx);
    if (this.docked !== pinned) { this.wasShown = false; return div(); }
    // Herdr paints a floating block's frame solid, so the folded dock shows nothing: spaces switch with ⌃1–9, ⌘K or ⌘B.
    if (!this.docked) return div();
    if (!this.wasShown) {
      const returned = shared("c-studio.mc-return");
      this.returning = Boolean(returned && returned !== this.lastReturn && Date.now() - returned < 2000);
      this.lastReturn = returned;
      this.wasShown = true;
      this.faded = true;
      const token = this.reveal = {};
      cx.timer.after(30, (c) => {
        if (this.reveal !== token || !this.wasShown) return;
        this.faded = false;
        c.notify();
      });
    }
    const open = this.docked || (placement()?.hovered ?? false);
    // A tab press becomes a move once the pointer leaves that tab.
    const moving = Boolean(this.drag && this.hoverTab !== this.drag.tab);
    if (!open) this.picking = null;
    const list = agents();
    const all = spaces();
    const mode = filterMode(shared(FILTER));

    const row = (s, i) => {
      const mine = list.filter((a) => a.space === s.id);
      const needs = mine.filter((a) => a.status === "blocked").length;
      const hovered = open && this.hover === s.id;
      const folded = (shared(FOLDED) ?? []).includes(s.id);
      const color = spaceColor(t, s);
      const sub = [s.branch, `${s.tabs.length} tab${s.tabs.length === 1 ? "" : "s"}`, mine.length ? `${mine.length} agent${mine.length === 1 ? "" : "s"}` : null].filter(Boolean).join(" · ");
      // Gaps are margins on the children, so a row hidden by the filter takes no room.
      return v_flex().id(`dock-${s.id}`).pb(6)
        .on_hover((h, c) => { this.hover = h ? s.id : (this.hover === s.id ? null : this.hover); c.notify(); })
        // A dock tab dropped anywhere on another space (its row or its tabs) moves there.
        .on_mouse_up("left", (_e, cx) => {
          const d = this.drag;
          if (!d || d.space === s.id) return;
          this.drag = null;
          cx.spawn(async (c) => { await moveTab(d.tab, s.id); c.notify(); });
        })
        .when(this.picking === s.id, (el) => el.on_mouse_down_out((_e, cx) => { this.picking = null; cx.notify(); }))
        .child(
          h_flex().id(`dock-row-${s.id}`).relative().h(46).px(8).gap(10).items_center().rounded(12)
            .hover((x) => x.bg(t.foreground + "14"))
            // A dock tab dropped on another space moves there.
            .on_mouse_down("left", (e) => {
              if (e.click_count > 1) return;
              if (s.active && open && s.tabs.length > 0) return this.toggleFold(s.id);
              run("space.select", { id: s.id });
            })
            .on_mouse_down("right", (_e, cx) => { this.picking = this.picking === s.id ? null : s.id; cx.notify(); })
            .child(div().relative().size(30).flex_none()
              .child(div().size(30).flex().items_center().justify_center().rounded(15)
                .bg(color + (s.active ? "1f" : "0f"))
                .text_color(color)
                .text_size(14).font_semibold().child(initial(s.name)))
              // A small dot only (the spinner stays in the rows below): working breathes, needs you pulses, ready is still.
              .when(Boolean(s.status) && s.status !== "idle", (el) => el.child(
                div().absolute().top(-2).right(-2).size(10).rounded(5).bg(t[s.status] ?? t.dim).border(2).border_color(t.popover.slice(0, 7))
                  .when(s.status === "working" || s.status === "blocked", (d) => d.loop("opacity", { from: 0.35, to: 1, period: s.status === "blocked" ? 1400 : 1800 })))))
            .child(v_flex().flex_1().min_w(0).gap(1)
              .child(div().truncate().text_size(14.5).font_medium().when(s.active, (d) => d.font_semibold()).text_color(s.active ? t.foreground : t.muted).child(s.name))
              .child(div().truncate().text_size(11.5).text_color(t.muted).child(sub)))
            .when(needs > 0 && !hovered, (el) => el.child(
              div().flex_none().px(7).h(18).flex().items_center().rounded(9).bg(t.blocked + "26")
                .text_size(11.5).font_semibold().text_color(t.blocked).child(`${needs} needs you`)))
            // A folded space still tells what its agents are doing.
            .when(folded && needs === 0 && !hovered, (el) => el.child(h_flex().flex_none().gap(8).items_center()
              .children(["working", "done"].map((k) => [k, mine.filter((a) => a.status === k).length]).filter(([, n]) => n > 0)
                .map(([k, n]) => h_flex().gap(3).items_center().child(this.dot(t, k, 6)).child(div().text_size(11.5).text_color(t[k] ?? t.dim).child(`${n}`))))
              .child(div().text_size(13).text_color(t.dim).child("›"))))
            .when(!folded && needs === 0 && !hovered && i < 9, (el) => el.child(div().flex_none().text_size(11.5).text_color(t.muted).child(this.shortcut(i + 1))))
            .when(hovered, (el) => el
              .child(this.iconButton(t, `dock-tab-${s.id}`, "+", () => {
                const active = s.tabs.find((c) => c.active) ?? s.tabs[0];
                const lead = panes().find((p) => p.tab === active?.id && p.focused) ?? panes().find((p) => p.tab === active?.id && p.cwd);
                run("space.select", { id: s.id });
                newTerminal(s.id, lead?.cwd ?? s.folder);
              }))
              .child(this.iconButton(t, `dock-close-${s.id}`, "×", () => run("space.close", { id: s.id })))))
        .when(open && this.picking === s.id, (el) => el.child(h_flex().id(`dock-colors-${s.id}`).h(32).mt(4).ml(48).gap(8).items_center()
          .children(SPACE_COLORS.map((k) => div().id(`dock-color-${s.id}-${k}`).size(18).rounded(9).bg(MARK[k]).cursor_pointer()
            .when(shared("space.colors")?.[s.id] === k, (d) => d.border(2).border_color(t.foreground))
            .hover((d) => d.opacity(0.8))
            .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); setSpaceColor(s.id, k); this.picking = null; cx.notify(); })))
          .child(div().w(1).h(16).bg(t.border))
          .child(div().id(`dock-rename-${s.id}`).px(6).py(2).rounded(6).text_size(12.5).text_color(t.muted).cursor_pointer()
            .hover((d) => d.bg(t.foreground + "14").text_color(t.foreground))
            .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); this.picking = null; run("space.rename", { id: s.id }); })
            .child("Rename…"))))
        .when(open && !folded && s.tabs.length > 0, (el) => el.children(s.tabs.map((c) => {
          const { name, program } = tabName(c);
          const st = c.status ? (STATUS[c.status] ?? STATUS.idle) : null;
          const since = c.status === "working" ? c.working_since : c.changed_at;
          const focused = s.active && c.active;
          const over = this.hoverTab === c.id;
          const dropHere = moving && this.drag.space === s.id && this.drag.tab !== c.id && over;
          // Where the dragged tab will land: above this one when it comes from below.
          const above = dropHere && s.tabs.findIndex((x) => x.id === c.id) < s.tabs.findIndex((x) => x.id === this.drag.tab);
          const lifted = moving && this.drag.tab === c.id;
          const row = h_flex().id(`dock-tab-row-${c.id}`).h(38).ml(36).mr(4).px(8).gap(8).items_center().rounded(8).tooltip(name)
            .relative()
            .hover((x) => x.bg(t.foreground + "14"))
            // Selected: icon and name in the space color, on a faint pill from the icon on.
            .when(focused, (el) => el.bg(t.foreground + "0d").font_semibold())
            .when(lifted, (el) => el.opacity(0.4))
            .on_mouse_down("left", (e) => {
              this.drag = { space: s.id, tab: c.id, grab: e.local_position ?? { x: 20, y: 19 }, width: e.bounds?.width ?? 200 };
              this.pointer = null;
              run("space.select", { id: s.id });
              run(e.click_count === 2 ? "tab.rename" : "tab.select", { id: c.id });
            })
            .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "c-studio-menu", kind: "popup", width: 200, props: { target: { id: c.id, space: s.id } } }); })
            .when(Boolean(program?.icon), (el) => el.child(programIcon(program, 15, focused ? color : t.muted)))
            .child(div().flex_1().min_w(0).truncate().text_size(13.5).text_color(focused ? color : t.muted).child(name))
            .when(isPinned(c.id) && !(over && !this.drag), (el) => el.child(svg("mods/workspace-chrome/pin.svg").size(12).flex_none().text_color(t.dim)))
            .when(over && !this.drag, (el) => el.child(this.iconButton(t, `dock-tab-close-${c.id}`, "×", () => closeTab(c.id))))
            // Status on the right, with its time: the left keeps a clean column of icons.
            .when(Boolean(st) && !(over && !this.drag) && (st !== STATUS.idle || Boolean(ago(since))), (el) => el.child(h_flex().flex_none().gap(5).items_center()
              .child(this.dot(t, c.status, 6))
              .child(div().text_size(11.5).text_color(t[st.key] ?? t.dim).child(c.status === "blocked" ? st.label : ago(since)))));
          // An empty slot opens where the dragged tab will land; the hover area includes it,
          // so the row moving down under the pointer doesn't lose the drop.
          const slot = (on, top) => div().h(on ? 42 : 0).flex_none().overflow_hidden()
            .transition("height", { duration: 240, easing: "ease-out" })
            .child(div().h(38).ml(36).mr(4).when(!top, (d) => d.mt(4)).rounded(8)
              .bg(t.foreground + "0d").border(1).border_color(t.foreground + "14"));
          // Active filter: idle tabs fold to nothing (height and opacity ease, no jump).
          const shown = tabShown(c, mode, s.active);
          return v_flex().id(`dock-tab-${c.id}`).flex_none().overflow_hidden()
            .h(shown ? 42 + (dropHere ? 42 : 0) : 0).opacity(shown ? 1 : 0)
            .transition("height", { duration: 240, easing: "ease-out" }).transition("opacity", { duration: 200, easing: "ease-out" })
            .on_hover((h, cx) => { this.hoverTab = h ? c.id : (this.hoverTab === c.id ? null : this.hoverTab); cx.notify(); })
            // Drop on another tab of the same space: take its place.
            .on_mouse_up("left", () => {
              const d = this.drag;
              // From another space: the space itself takes the drop.
              if (!d || d.space !== s.id) return;
              this.drag = null;
              if (d.tab === c.id) return;
              reorderTab(d.tab, s.tabs.findIndex((x) => x.id === c.id) + 1);
            })
            // The gap above, as a child: padding would keep a hidden row 4px tall.
            .child(div().h(4).flex_none())
            .child(slot(Boolean(dropHere && above), true))
            .child(row)
            .child(slot(Boolean(dropHere && !above), false));
        })))
        // A tab dragged from another space: an empty slot opens at the end, where it will land.
        .child(div().h(moving && this.drag.space !== s.id && hovered ? 42 : 0).flex_none().overflow_hidden()
          .transition("height", { duration: 240, easing: "ease-out" })
          .child(div().h(38).mt(4).ml(36).mr(4).rounded(8)
            .bg(t.foreground + "0d").border(1).border_color(t.foreground + "14")));
    };

    const footerButton = (id, glyph, label, action) =>
      h_flex().id(id).flex_none().h(36).px(8).gap(10).items_center().rounded(10).text_color(t.muted)
        .hover((x) => x.bg(t.foreground + "14").text_color(t.foreground)).on_click(action)
        .child(div().w(30).flex_none().flex().justify_center().text_size(15).child(glyph))
        .child(div().text_size(13.5).truncate().child(label));

    return v_flex().id("dock-root").when(this.docked, (el) => el.w_full()).when(!this.docked, (el) => el.w(dockWidth())).py(10)
      .on_mouse_up("left", (_e, cx) => { this.drag = null; cx.notify(); }).px(open ? 10 : 4).gap(6)
      .when(Boolean(moving), (el) => el.cursor_grabbing())
      // The ghost follows the pointer; released anywhere else, the drag is over.
      .on_window_mouse_move((e, cx) => {
        if (!this.drag) return;
        if (e.pressed_button !== "left") { this.drag = null; this.pointer = null; return cx.notify(); }
        this.pointer = e.local_position;
        cx.notify();
      })
      .relative()
      .when(Boolean(moving && this.pointer), (el) => el.child(this.ghost(t)))
      .when(this.docked, (el) => el.h_full().min_h(0).bg(level(t).glass).rounded(16)
        .when(!this.returning, (d) => d.opacity(this.faded ? 0 : 1).transition("opacity", { duration: 280, easing: "ease-out" })))
      .child(
        h_flex().id("dock-head").flex_none().h(30).px(8).items_center().gap(10)
          .child(div().w(30).flex_none().flex().justify_center().child(svg("mods/workspace-chrome/layers.svg").size(15).text_color(t.muted)))
          .child(div().flex_1().min_w(0).truncate().text_size(11).font_semibold().text_color(t.muted).child("SPACES"))
          .child(this.filterControl(t, mode)))
      // Only the spaces scroll; the head and "New space" stay in view.
      .child(v_flex().id("dock-list").gap(6).when(this.docked, (el) => el.flex_1().min_h(0).overflow_y_scroll())
        .when(this.returning, (el) => el.opacity(this.faded ? 0.85 : 1).transition("opacity", { duration: 240, easing: "ease-out" }))
        .children(all.map((s, i) => row(s, i).flex_none())))
      // Closed, only the icon column peeks out: keep the line under the icons.
      .child(div().flex_none().h(1).my(2).bg(t.border).when(open, (d) => d.mx(8)).when(!open, (d) => d.w(30).ml(8)))
      .child(footerButton("dock-new", "+", "New space", () => run("space.new")));
  }
}
