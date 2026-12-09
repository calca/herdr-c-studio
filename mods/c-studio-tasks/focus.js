// The handoff from Mission Control (c-studio-mc): a card click there sets shared FOCUS to
// { project, id, at } and shows this mod beside the board; null closes it again.
// Plain JS so it can be tested; c-studio-mc/main.js writes the same key (TASK_FOCUS).
export const FOCUS = "c-studio-tasks.focus";
// A Tasks copy that starts later (another layout) must not jump to an old request.
export const FOCUS_MAX_AGE = 10000;

// The focus request when it is new to this copy (`seen`: the last `at` it acted on), else null.
export function focusNews(focus, seen, now, maxAge = FOCUS_MAX_AGE) {
  if (!focus || typeof focus !== "object" || focus.id == null || !focus.project) return null;
  const at = Number(focus.at);
  if (!Number.isFinite(at) || at <= (seen ?? 0) || now - at > maxAge) return null;
  return { project: String(focus.project), id: focus.id, at };
}

// The footer's Chat / New session row. Mission Control's tasks are the factory's, and so is any task
// with a live factory session: only its "<Role> at work · Open session" row shows there.
export const manualActions = (host, ses) => host !== "mc" && !ses;

// What a Mission Control panel hands to the copy that replaces it when the window resizes.
export const MC_STATE = "c-studio-tasks.mcState";

// The factory's live session on a task (shared "c-studio-factory.sessions": {ref, role, terminal, goal}):
// its worker or reviewer first, else the lead running it as a goal (a lead's ref is its goal's).
// `live`: the terminals that still run.
export function factorySession(sessions, live, project, id) {
  const ref = `${project}#${id}`;
  const list = (Array.isArray(sessions) ? sessions : []).filter((s) => s?.ref === ref && live.has(s.terminal));
  return list.find((s) => s.role !== "lead") ?? list[0] ?? null;
}
