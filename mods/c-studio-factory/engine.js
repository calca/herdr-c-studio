// Pure helpers for the engine loop in main.js.
import { goalsOf, leadCap, goalOf } from "./goals.js";

export function agentMap(list) {
  const map = {};
  for (const a of list ?? []) map[a.address] = { status: a.status, since: a.since ?? null };
  return map;
}

export const tabName = (task, role) => `${task.ref} · ${role}`;

export function escalationComment(reason, s) {
  const where = `Its work is on branch ${s.branch} in ${s.worktree}.`;
  if (reason === "stopped") return `The factory's agent stopped without finishing. ${where}`;
  if (reason === "idle") return `The factory's agent went quiet for 2 minutes without moving the task. ${where}`;
  return `The factory's agent has been waiting for an answer for 10 minutes: look at tab ${tabName(s, s.role === "reviewer" ? "review" : (s.role ?? "worker"))}.`;
}

export function buildSession(task, wt, reply, now, role = "worker") {
  const s = { ref: task.ref, id: task.id, role, terminal: reply.terminal ?? null, tab: reply.tab ?? null, worktree: wt.path, branch: wt.branch, started: now };
  return role === "lead" ? { ...s, goal: task.id } : s;
}

// What `herdr-app do` printed: JSON on success, {error} (exit 1) on failure.
export function parseDo(result) {
  let data = null;
  try { data = JSON.parse(result.stdout); } catch { data = null; }
  if (result.code !== 0 || data?.error) return { ok: false, error: data?.error ?? (result.stderr || result.stdout || `exit ${result.code}`).trim(), data };
  return { ok: true, data: data ?? {}, error: null };
}

// The tab of a terminal, when the reply names only the terminal (panes() entries).
export const findTab = (panes, terminal) => panes.find((p) => p.terminal === terminal)?.tab ?? null;

// `ready`: the settings' readiness ({ok, why}, config.js) or null when not yet known; Mission
// Control's switch turns the factory on only when it is ok, and says `why` when it isn't.
export function buildStatus({ on, sessions, cap, tasks, error, stats, summaries, results, now, ready }) {
  const board = boardOf(tasks, sessions, stats, summaries, now);
  return {
    // `loaded`: built from a real board read (Mission Control shows a skeleton until then).
    on: !!on, running: (sessions ?? []).length, cap, error: error ?? null, loaded: Array.isArray(tasks), ready: ready ?? null, ...board,
    goals: goalsOf(tasks), leadCap: leadCap(cap), results: results ?? {},
  };
}

// Mission Control's Factory board, in this order: Needs you (escalated tasks and finished goals),
// Queue (ready todo tasks), Working (one card per live session), Review (approved work waiting on
// you; `merge` / `toMerge` internally) and Done (tasks closed in the last day).
const COLUMN_MAX = 8;
export const DONE_WINDOW_MS = 24 * 3600 * 1000;
// `g`: the id of the goal a task belongs to (its g<id> tag), for the goal chip on its card.
const gOf = (t) => (goalOf(t) === null ? {} : { g: goalOf(t) });
const card = (t) => ({ ref: t.ref, id: t.id, title: t.title, human: t.human, escalated: t.escalated, waiting: t.waiting, ...gOf(t) });
const order = (a, b) => a.priority - b.priority || a.position - b.position;

// Who asks: a tag on the task, read straight off instead of fetching a comment.
const from = (t) => (t.tags.includes("lead") ? "lead" : t.tags.includes("factory") ? "factory" : "worker");
const needCard = (t) => {
  const c = { ref: t.ref, id: t.id, title: t.title, from: from(t), ...gOf(t) };
  if (t.tags.includes("goal")) c.goal = true;
  return c;
};
const finishedCard = (g) => ({ ref: g.ref, id: g.id, title: g.title, from: "lead", goal: true, finished: true });

// Done: closed within the last 24 h (Kanzo's updated_at), newest first, at most COLUMN_MAX. Goals are
// left out: a finished goal already shows in Needs you.
export function doneOf(tasks, now = Date.now()) {
  return (tasks ?? []).filter((t) => t.status === "done" && !t.tags.includes("goal"))
    .map((t) => ({ t, at: Date.parse(t.updatedAt ?? "") }))
    .filter(({ at }) => Number.isFinite(at) && now - at <= DONE_WINDOW_MS)
    .sort((a, b) => b.at - a.at)
    .slice(0, COLUMN_MAX)
    .map(({ t }) => ({ ref: t.ref, id: t.id, title: t.title, at: t.updatedAt, ...gOf(t) }));
}

export function boardOf(tasks, sessions, stats, summaries, now = Date.now()) {
  const taken = new Set((sessions ?? []).map((s) => s.ref));
  const all = tasks ?? [];
  const byRef = new Map(all.map((t) => [t.ref, t]));

  const queue = all.filter((t) => t.status === "todo" && !t.human && !t.tags.includes("goal") && !taken.has(t.ref))
    .sort((a, b) => (a.waiting.length > 0) - (b.waiting.length > 0) || order(a, b));

  // Leads first: the goal's lead is the agent to find at a glance. A lead's `g` is its own goal.
  const working = (sessions ?? []).map((s) => ({ ref: s.ref, id: s.id, title: byRef.get(s.ref)?.title ?? s.ref, role: s.role, terminal: s.terminal ?? null,
    ...(s.role === "lead" ? { g: s.goal ?? s.id } : gOf(byRef.get(s.ref) ?? { tags: [] })) }))
    .sort((a, b) => (b.role === "lead") - (a.role === "lead"));

  const merge = all.filter((t) => t.status === "review" && t.escalated && t.tags.includes("merge")).sort(order)
    .map((t) => ({ ref: t.ref, id: t.id, title: t.title, summary: summaries?.[t.ref] ?? null, stats: stats?.[t.ref] ?? null, ...gOf(t) }));

  const needs = [
    ...all.filter((t) => t.escalated && t.status === "review" && !t.tags.includes("merge") && !t.tags.includes("finished")).sort(order).map(needCard),
    ...all.filter((t) => t.tags.includes("goal") && t.status === "review" && t.escalated && t.tags.includes("finished")).sort(order).map(finishedCard),
  ];

  return {
    queue: queue.slice(0, COLUMN_MAX).map(card), working: working.slice(0, COLUMN_MAX),
    merge: merge.slice(0, COLUMN_MAX), needs: needs.slice(0, COLUMN_MAX), toMerge: merge.length, done: doneOf(all, now),
  };
}

export function worktreeRoot(settingsText, userHome) {
  const directory = (settingsText ? JSON.parse(settingsText) : {})?.worktrees?.directory ?? "~/.herdr/worktrees";
  if (typeof directory !== "string" || !directory.trim()) throw new Error("worktrees.directory must be a non-empty path.");
  let path = directory.replace(/\\/g, "/");
  if (path === "~" || path.startsWith("~/")) path = userHome.replace(/\/$/, "") + path.slice(1);
  if (!path.startsWith("/")) throw new Error("worktrees.directory must be an absolute path or start with ~/.");
  return path.replace(/\/+$/, "");
}

// Sessions a new leader inherits are judged only after the start-up grace, counted from when it took the lease.
export const graceSessions = (sessions, leaderSince) =>
  leaderSince == null ? sessions : sessions.map((s) => ({ ...s, started: Math.max(s.started ?? 0, leaderSince) }));

export const restorable = (sessions, tasks) => {
  const doing = new Set((tasks ?? []).filter((t) => t.status === "doing").map((t) => t.ref));
  return sessions.filter((s) => doing.has(s.ref));
};

export const sameSession = (a, b) => a.ref === b.ref && a.role === b.role;
export const withoutSession = (sessions, s) => sessions.filter((x) => !sameSession(x, s));

// Review rounds and stuck reports per task ref. `prevTasks` is a Map ref -> task (or null).
export function nextCounts(counts, prevTasks, tasks, actions) {
  const out = Object.fromEntries(Object.entries(counts ?? {}).map(([k, v]) => [k, { rounds: v.rounds ?? 0, stuck: v.stuck ?? 0, ...(v.tooMany != null ? { tooMany: v.tooMany } : {}) }]));
  const bump = (ref, key) => { out[ref] ??= { rounds: 0, stuck: 0 }; out[ref][key]++; };
  for (const t of tasks ?? []) {
    const before = prevTasks?.get(t.ref);
    if (before?.status === "review" && before.tags.includes("reviewing") && t.status === "todo") bump(t.ref, "rounds");
  }
  for (const a of actions ?? []) {
    if (a.kind === "ask" || a.kind === "escalate") bump(a.session.ref, "stuck");
    else if (a.kind === "too-many") { out[a.goal.ref] ??= { rounds: 0, stuck: 0 }; out[a.goal.ref].tooMany = a.count; }
    else if (a.kind === "escalate-task" && a.reason === "rounds") { out[a.task.ref] ??= { rounds: 0, stuck: 0 }; out[a.task.ref].rounds = 0; }
  }
  return out;
}

// One message per idle (or done) lead: its queued lines, joined. Others keep their queue.
export function deliver(inbox, leads, agents) {
  const rest = { ...(inbox ?? {}) };
  const send = [];
  for (const l of leads ?? []) {
    const lines = rest[l.goal];
    const status = agents?.[l.terminal]?.status;
    if (!lines?.length || (status !== "idle" && status !== "done")) continue;
    send.push({ terminal: l.terminal, text: `Factory update:\n${lines.join("\n")}` });
    delete rest[l.goal];
  }
  return { send, inbox: rest };
}

// Who-asks and review tags belong to the task's last round: a worker starting it again clears
// them, or a stale `ask` would read as a new question when it next goes to review.
const ROUND_TAGS = ["ask", "lead", "factory", "reviewing", "merge"];
export function freshTags(tags) {
  const keep = (tags ?? []).filter((t) => !ROUND_TAGS.includes(t));
  return keep.length === (tags ?? []).length ? null : keep;
}

export const withoutRequests = (list, ids) => (list ?? []).filter((r) => !ids.includes(r.id));
