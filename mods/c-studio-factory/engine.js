// Pure helpers for the engine loop in main.js.

export function agentMap(list) {
  const map = {};
  for (const a of list ?? []) map[a.address] = { status: a.status, since: a.since ?? null };
  return map;
}

export function escalationComment(reason, s) {
  const where = `Its work is on branch ${s.branch} in ${s.worktree}.`;
  if (reason === "stopped") return `The factory's agent stopped without finishing. ${where}`;
  if (reason === "idle") return `The factory's agent went quiet for 2 minutes without moving the task. ${where}`;
  return `The factory's agent has been waiting for an answer for 10 minutes: look at tab ${s.ref} · worker.`;
}

export const tabName = (task, role) => `${task.ref} · ${role}`;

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

export function buildStatus({ on, sessions, cap, tasks, error }) {
  return { on: !!on, running: sessions.length, cap, review: (tasks ?? []).filter((t) => t.status === "review").length, error: error ?? null, ...boardOf(tasks, sessions) };
}

// Mission Control's Factory board. Queue: the todo tasks a worker can take, ready ones first.
// Review: finished work waiting for a person. Needs you: escalated tasks and the ready ones for a person.
const COLUMN_MAX = 8;
const card = (t) => ({ ref: t.ref, id: t.id, title: t.title, human: t.human, escalated: t.escalated, waiting: t.waiting });
const order = (a, b) => a.priority - b.priority || a.position - b.position;
export function boardOf(tasks, sessions) {
  const taken = new Set((sessions ?? []).map((s) => s.ref));
  const all = (tasks ?? []).filter((t) => !t.tags.includes("goal"));
  const queue = all.filter((t) => t.status === "todo" && !t.human && !taken.has(t.ref))
    .sort((a, b) => (a.waiting.length > 0) - (b.waiting.length > 0) || order(a, b));
  const reviews = all.filter((t) => t.status === "review" && !t.escalated).sort(order);
  const needs = [
    ...all.filter((t) => t.escalated && t.status !== "done").sort(order),
    ...all.filter((t) => t.human && !t.escalated && t.status === "todo" && t.waiting.length === 0).sort(order),
  ];
  // Doing: titles for the Working column's cards.
  const doing = all.filter((t) => t.status === "doing" && !t.escalated);
  return { queue: queue.slice(0, COLUMN_MAX).map(card), reviews: reviews.slice(0, COLUMN_MAX).map(card), needs: needs.slice(0, COLUMN_MAX).map(card), doing: doing.map(card) };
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
