// The dock's "All | Active" filter, kept pure so it can be tested.
export const FILTER = "c-studio-dock.filter";

// Anything other than "active" (unset, stale values) means "all".
export const filterMode = (value) => (value === "active" ? "active" : "all");

const LIVE = new Set(["blocked", "working", "done"]);

// Whether a tab row shows: in Active mode only tabs that need you, work or are ready,
// plus the focused tab of the active space so you never lose where you are.
export function tabShown(tab, mode, spaceActive) {
  if (filterMode(mode) === "all") return true;
  return LIVE.has(tab?.status) || Boolean(spaceActive && tab?.active);
}
