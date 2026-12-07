// The round buttons of the tab bar (Space, Mission Control, Factory), as Mission Control's header shows them.
// Plain JS so it can be tested; copies of the helpers in c-studio-tabs/factory-button.js and main.js
// (Herdr mods can't import across folders), so keep them in step.

// The Factory button's dot: "error" when the factory reports one, "attention" when something
// waits for you (To merge + Needs you), else "none".
export function factoryDot(status) {
  if (status?.error) return "error";
  return (status?.toMerge ?? 0) + (status?.needs?.length ?? 0) > 0 ? "attention" : "none";
}

// Icon color: the factory space's color while the factory is on, else null (the button's grey).
export const factoryIconColor = (status, spaceColor) => (status?.on && spaceColor ? spaceColor : null);

// Shown once a factory project is set, or while the factory is on or reports an error.
export const factoryShown = (store, status) => Boolean(store?.spaces?.[store?.space]?.project || status?.on || status?.error);

// The active look of a round button: the glass fill (#rrggbbaa) mixed 70/30 with a color, as in the tab bar.
export function mixTint(fill, color) {
  if (!/^#[0-9a-f]{6}/i.test(color ?? "")) return fill;
  const mix = (i) => Math.round(parseInt(fill.slice(i, i + 2), 16) * 0.7 + parseInt(color.slice(i, i + 2), 16) * 0.3).toString(16).padStart(2, "0");
  return "#" + mix(1) + mix(3) + mix(5) + fill.slice(7, 9);
}
