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

// A lead card's second line: the goal it runs, its progress, and what it is doing.
export const leadNote = (goal, title) => `${goal?.title ?? title} · ${goal ? `${goal.done}/${goal.total} · ` : ""}listening`;

// The goal chip's text: the goal's title cut to about 16 characters.
export const chipText = (title, max = 16) => {
  const s = String(title ?? "").trim();
  return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
};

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

// A failed Merge stays disabled for a while, then can be tried again: its cause (a dirty main
// checkout, no git identity) is often fixed outside the board, which wouldn't re-enable it.
// A merge that went through with something to tell (e.g. cleanup failed) is a calm, short-lived notice.
export const NOTICE_MS = 8000;
export const noticeOf = (r) => (r?.ok && r.note ? String(r.note) : null);

export const MERGE_RETRY_MS = 30_000;
export const mergeBlocked = (fail, now) => Boolean(fail && !fail.sendback && now - (fail.at ?? 0) < MERGE_RETRY_MS);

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
// The board's own routes: #<project> for a project, #<project>/<id> for a task.
export const boardUrl = (base, project) => `${base.replace(/\/+$/, "")}/#${encodeURIComponent(project)}`;
export const taskUrl = (base, project, id) => `${boardUrl(base, project)}/${id}`;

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

// Board order is Needs you, Queue, Working, Review (`merge`), Done.
export const BOARD_COLUMNS = ["needs", "queue", "working", "merge", "done"];

// The board's width (window minus panel margins and padding, and the detail panel when open); Done is the
// first column to go when five of them would be cramped. 250: a Review card's Merge · Changes · Send back row.
export const COLUMN_MIN = 250;
export const showDone = (width, panelOpen) => (width ?? 0) - 64 - (panelOpen ? PANEL_WIDTH + 20 : 0) >= 5 * COLUMN_MIN + 4 * 16;

// What a Done card says under its title.
export const doneNote = (at, ago) => {
  const ms = Date.parse(at ?? "");
  return Number.isNaN(ms) ? "closed" : `closed ${ago(ms)} ago`;
};
// Follows the selected card as its task moves on the board: the same column (and role) when it is
// still there, else wherever it went; null once it has left the board (the panel closes).
export function relocate(selected, status) {
  if (!selected) return null;
  if (selected.column === "goal") {
    const g = (status?.goals ?? []).find((x) => x.ref === selected.ref);
    return g ? { ...selected, title: g.title ?? selected.title } : null;
  }
  const at = (col) => (status?.[col] ?? []).filter((x) => x.ref === selected.ref);
  const pickIn = (col) => {
    const hits = at(col);
    const hit = hits.find((x) => !selected.role || x.role === selected.role) ?? hits[0];
    return hit ? { ...selected, column: col, role: col === "working" ? hit.role ?? null : selected.role, title: hit.title ?? selected.title } : null;
  };
  return pickIn(selected.column) ?? BOARD_COLUMNS.filter((c) => c !== selected.column).map(pickIn).find(Boolean) ?? null;
}

// A small button's click: never reaches the card under it, and acts only when enabled.
export const buttonClick = (enabled, action) => (_e, cx) => {
  cx.stop_propagation();
  if (enabled) action(cx);
};

const ROLES = { worker: "Worker", reviewer: "Review", review: "Review", lead: "Lead" };
export const roleLabel = (role) => (role ? ROLES[role] ?? role : null);

// What the detail panel says when Kanzo's answer is not a task.
export const detailError = (status) => (status === 404 ? "Task not found" : "Kanzo didn't answer");

// A space's color as the dock keeps it (shared "space.colors": a theme color name or #rrggbb, as
// kit.js spaceColor), else the theme's accent.
export const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };
export function spaceAccent(colors, space, theme, fallback) {
  const key = space && space.name !== "~" ? colors?.[space.id] : null;
  if (!key) return fallback;
  if (key.startsWith("#")) return key.slice(0, 7);
  return MARK[key] ?? theme?.[key]?.slice(0, 7) ?? fallback;
}
// Text on a colored fill: white unless the color is light.
export function onColor(hex) {
  const m = /^#?([0-9a-f]{6})/i.exec(hex ?? "");
  if (!m) return "#ffffff";
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(m[1].slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45 ? "#1d1d1f" : "#ffffff";
}

// A goal's tasks (tagged g<id>), each with where it is: its board column, else its Kanzo status.
const COLUMN_LABELS = { needs: "Needs you", queue: "Queue", working: "Working", merge: "Review", done: "Done" };
const STATUS_LABELS = { todo: "To do", doing: "Doing", review: "Review", done: "Done" };
export function goalChildren(tasks, project, goalId, status) {
  return (tasks ?? [])
    .filter((t) => t.project === project && (t.tags ?? []).includes(`g${goalId}`))
    .map((t) => {
      const ref = `${t.project}#${t.id}`;
      const col = BOARD_COLUMNS.find((c) => (status?.[c] ?? []).some((x) => x.ref === ref));
      return { ref, id: t.id, title: t.title, done: t.status === "done", where: col ? COLUMN_LABELS[col] : STATUS_LABELS[t.status] ?? t.status };
    })
    .sort((a, b) => Number(a.done) - Number(b.done) || a.id - b.id);
}
