// Which tabs the bar shows. A contiguous window of `max` tabs that holds the active one,
// moved by `start` once the arrows have shifted it (null = follow the active tab).
export function overflow(tabs, max, start = null) {
  const n = tabs.length;
  const size = Math.max(1, max);
  if (n <= size) return { shown: tabs, start: 0, left: [], right: [], blockedLeft: false, blockedRight: false };
  const at = Math.max(0, tabs.findIndex((t) => t.active));
  const auto = at < size ? 0 : at - size + 1;
  const from = Math.min(Math.max(start ?? auto, 0), n - size);
  const left = tabs.slice(0, from), right = tabs.slice(from + size);
  const blocked = (list) => list.some((t) => t.status === "blocked");
  return { shown: tabs.slice(from, from + size), start: from, left, right, blockedLeft: blocked(left), blockedRight: blocked(right) };
}
