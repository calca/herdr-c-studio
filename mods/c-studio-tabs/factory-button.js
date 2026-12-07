// The Factory button's dot: "error" when the factory reports one, "attention" when something
// waits for you (To merge + Needs you), else "none".
export function factoryDot(status) {
  if (status?.error) return "error";
  return (status?.toMerge ?? 0) + (status?.needs?.length ?? 0) > 0 ? "attention" : "none";
}

// Icon color: the factory space's color while the factory is on, else null (the button's grey).
export const factoryIconColor = (status, spaceColor) => (status?.on && spaceColor ? spaceColor : null);

// Shown once a factory project is set (the settings dialog sets the space alone), or while the factory is on or reports an error.
export const factoryShown = (store, status) => Boolean(store?.spaces?.[store?.space]?.project || status?.on || status?.error);
