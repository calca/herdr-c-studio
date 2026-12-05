// Pure helpers for Mission Control's Factory view (no Herdr calls, so they can be tested).

// Appends to the factory's shared request list without dropping anyone else's entries.
export const withRequest = (list, req) => [...(Array.isArray(list) ? list : []), req];

export const requestId = (now = Date.now()) => `mc-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

// What a Working card says under its title: the role, and how long it has run.
export function workingNote(role, started, ago) {
  if (role === "lead") return "lead · listening";
  const r = role ?? "worker";
  return started ? `${r} · ${ago(started)}` : `${r} · starting`;
}

// Who a Needs-you card is waiting on.
export function needsNote(q) {
  if (q.finished) return "goal finished";
  if (q.from === "lead") return "from the lead";
  if (q.from === "factory") return "from the factory";
  return "asks";
}

export const GOAL_WORDS = { running: "lead active", queued: "queued", waiting: "needs you", finished: "finished" };

// The board without what changes on every pass, so a failed merge stays shown until the board itself moves.
export const boardSig = (fs) => JSON.stringify([fs?.queue, fs?.working?.map((w) => [w.ref, w.role]), fs?.merge?.map((m) => [m.ref, m.stats]), fs?.needs, fs?.goals]);

// Where the factory keeps a task's worktree (mods/c-studio-factory/launch.js worktreePath).
export function worktreeFolder({ directory, home, repo, project, id }) {
  let root = typeof directory === "string" && directory.trim() ? directory : "~/.herdr/worktrees";
  if (root === "~" || root.startsWith("~/")) root = home.replace(/\/$/, "") + root.slice(1);
  const name = repo.replace(/\/+$/, "").split("/").pop();
  return `${root.replace(/\/+$/, "")}/${name}/factory-${project}-${id}`;
}

// The detail panel needs room beside four columns; below this width a click acts at once.
export const PANEL_MIN_WIDTH = 1280;
export const PANEL_WIDTH = 360;
// What a card click does: select (panel), else go to the running agent, else open the task in Kanzo.
export function clickAction({ width, agent }) {
  if ((width ?? 0) >= PANEL_MIN_WIDTH) return "panel";
  return agent ? "session" : "kanzo";
}

// Kanzo's board address from ~/kanzo/config.toml (its port), as the factory and Tasks mods read it.
export function kanzoBase(configText) {
  const port = /^\s*port\s*=\s*(\d+)/m.exec(configText ?? "")?.[1] ?? "4242";
  return `http://localhost:${port}`;
}
// The board's own route for a task: #<project>/<id>.
export const taskUrl = (base, project, id) => `${base.replace(/\/+$/, "")}/#${encodeURIComponent(project)}/${id}`;

// The factory's branch for a task (launch.js branchFor / leadBranchFor).
export const branchName = (project, id, tags) => `factory/${project}-${(tags ?? []).includes("goal") ? "goal-" : ""}${id}`;

// Markdown emphasis and code ticks read as noise in a small preview.
export const plain = (text) => String(text ?? "").replace(/\*\*|__|`/g, "").trim();

// The last few comments, newest first, each cut to a short preview.
export function recentComments(comments, count = 3, max = 280) {
  return [...(comments ?? [])].reverse().slice(0, count).map((c) => {
    const body = plain(c.body);
    return { author: c.author ?? "", at: c.created_at ?? c.at ?? null, body: body.length > max ? body.slice(0, max - 1).trimEnd() + "…" : body };
  });
}
