// Pure helpers for a goal's lead: its g<id> tag, progress, and wake-up messages.

const G_TAG_RE = /^g(\d+)$/;

export function goalOf(task) {
  for (const tag of task.tags ?? []) {
    const m = G_TAG_RE.exec(tag);
    if (m) return Number(m[1]);
  }
  return null;
}

const order = (a, b) => a.priority - b.priority || a.position - b.position;

// Open goals only (done goals are closed by you and drop off the row).
export function goalsOf(tasks) {
  const list = tasks ?? [];
  const goals = list.filter((t) => t.tags.includes("goal") && t.status !== "done").sort(order);
  return goals.map((g) => {
    const children = list.filter((t) => goalOf(t) === g.id);
    let state = "queued";
    if (g.status === "doing") state = "running";
    else if (g.status === "review" && g.tags.includes("finished")) state = "finished";
    else if (g.status === "review" && g.escalated) state = "waiting";
    return { ref: g.ref, id: g.id, title: g.title, state, done: children.filter((t) => t.status === "done").length, total: children.length };
  });
}

// At least one slot always stays free for workers and reviewers.
export const leadCap = (cap) => (cap < 2 ? 0 : Math.min(2, cap - 1));

const hasLead = (leads, goalId) => (leads ?? []).some((l) => l.goal === goalId);
const firstLine = (text) => (text ?? "").split("\n")[0];

// One-line messages the engine sends into a lead's tab for events on its g<id> tasks, built
// by diffing the previous board (`prev`, ref -> task) against the current one.
export function wakeups(prev, tasks, leads) {
  const list = tasks ?? [];
  const out = [];

  for (const t of list) {
    const gid = goalOf(t);
    if (gid === null || !hasLead(leads, gid)) continue;
    const before = prev?.get(t.ref);
    const wasAsk = before?.status === "review" && before.tags.includes("ask");
    const wasMerge = before?.status === "review" && before.tags.includes("merge");

    if (t.status === "review" && t.tags.includes("ask") && !wasAsk) {
      out.push({ goal: gid, text: `#${t.id} asks: ${firstLine(t.comment ?? t.title)}` });
    } else if (t.status === "review" && t.tags.includes("merge") && !wasMerge) {
      out.push({ goal: gid, text: `#${t.id} approved, waiting for merge` });
    } else if (t.status === "done" && before?.status !== "done") {
      out.push({ goal: gid, text: `#${t.id} merged` });
    } else if (wasMerge && t.status === "review" && !t.tags.includes("merge") && t.escalated) {
      out.push({ goal: gid, text: `#${t.id} has a merge conflict, waiting for you` });
    } else if (before?.status === "review" && t.status === "todo") {
      if (before.tags.includes("merge")) out.push({ goal: gid, text: `#${t.id} sent back by you${t.comment ? `: ${firstLine(t.comment)}` : ""}` });
      else if (before.escalated) out.push({ goal: gid, text: `#${t.id} answered by you` });
    }
  }

  for (const g of list) {
    if (!g.tags.includes("goal") || !hasLead(leads, g.id)) continue;
    const before = prev?.get(g.ref);
    if (before?.status === "review" && before.escalated && g.status === "doing") {
      out.push({ goal: g.id, text: "you answered on the goal" });
      continue;
    }
    const children = list.filter((t) => goalOf(t) === g.id);
    if (children.length === 0 || !children.every((c) => c.status === "done")) continue;
    const wasAllDone = children.every((c) => prev?.get(c.ref)?.status === "done");
    if (!wasAllDone) out.push({ goal: g.id, text: "all tasks merged" });
  }

  return out;
}
