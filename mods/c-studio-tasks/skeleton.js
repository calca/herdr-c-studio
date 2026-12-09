// The task view while Kanzo answers: what is known shows, the rest is a skeleton of the same size,
// and each part cross-fades in as it arrives. Plain JS so it can be tested.

// Task details seen lately, by ref ("project#id"), shared by every copy: reopening a task (or the copy
// a resize opens) shows it at once and refreshes behind. Board statuses and projects ride along.
export const DETAILS = "c-studio-tasks.details";
export const DETAILS_MAX = 24;

// `cache` with `ref` set to `detail`, newest last, at most `max` entries.
export function cachePut(cache, ref, detail, max = DETAILS_MAX) {
  const items = Object.entries(cache?.items ?? {}).filter(([k]) => k !== ref);
  items.push([ref, detail]);
  return { ...(cache ?? {}), items: Object.fromEntries(items.slice(-max)) };
}

export const cacheGet = (cache, ref) => cache?.items?.[ref] ?? null;

// Which parts of the task view are real: the #id · project line and title, the status and Human /
// Agents controls, and the body (description, goal tasks, comments).
export function sections(task, statuses, detail) {
  return {
    head: Boolean(task?.title),
    controls: Boolean(task?.status) && Array.isArray(statuses) && statuses.length > 0,
    body: Boolean(detail),
  };
}

// The parts that were a skeleton in `before` and are real in `now`: they fade in.
export const revealed = (before, now) => Object.keys(now ?? {}).filter((k) => now[k] && before && !before[k]);
