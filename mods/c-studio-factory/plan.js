// The factory planner: a pure function from the current state to actions.
import { goalOf, leadCap } from "./goals.js";

const IDLE_MS = 120_000;
const BLOCKED_MS = 600_000;
const START_GRACE_MS = 60_000;
const MAX_GOAL_TASKS = 15;

// agents() addresses are `t7`, or `machine/t7` for another machine; factory sessions are local.
const sameTerminal = (address, terminal) => Boolean(address) && address === terminal;

function agentOf(agents, terminal) {
  const key = Object.keys(agents).find((k) => sameTerminal(k, terminal));
  return key === undefined ? null : agents[key];
}

const aged = (a, now, ms) => a.since != null && now - a.since >= ms;
const order = (a, b) => a.priority - b.priority || a.position - b.position;
const hasLiveLead = (sessions, goalId) => sessions.some((s) => s.role === "lead" && s.goal === goalId);

// Whether a session's role is still doing the work it was started for.
function isLive(role, task) {
  if (!task) return false;
  if (role === "reviewer") return task.status === "review" && task.tags.includes("reviewing");
  // A goal escalated for anything but being finished (15-task limit, lead blocked) keeps its lead.
  if (role === "lead") return task.status === "doing" || (task.status === "review" && task.escalated && !task.tags.includes("finished"));
  return task.status === "doing";
}

// A g<id> task's stuck worker asks its lead first; only the 2nd stuck comment escalates to you.
function reportEscalate(s, task, reason, sessions, counts) {
  if (s.role === "worker") {
    const gid = goalOf(task);
    if (gid !== null && (counts[task.ref]?.stuck ?? 0) < 1 && hasLiveLead(sessions, gid)) return [{ kind: "ask", session: s, reason }];
  }
  return [{ kind: "escalate", session: s, reason }];
}

function look(s, task, agent, now, sessions, counts) {
  if (!isLive(s.role, task)) {
    if (!agent) return [{ kind: "close", session: s }, { kind: "forget", session: s }];
    return agent.status === "working" ? [] : [{ kind: "close", session: s }];
  }
  if (s.role === "lead") {
    // Idle never escalates a lead; only a prompt left blocked for 10 minutes does, and only
    // once (an already-escalated goal keeps its lead live without repeating the escalation).
    if (task.status === "doing" && !task.escalated && agent?.status === "blocked" && aged(agent, now, BLOCKED_MS)) {
      return [{ kind: "escalate-goal", session: s }];
    }
    return [];
  }
  if (!agent) return reportEscalate(s, task, "stopped", sessions, counts);
  if ((agent.status === "idle" || agent.status === "done") && aged(agent, now, IDLE_MS)) return reportEscalate(s, task, "idle", sessions, counts);
  if (agent.status === "blocked" && aged(agent, now, BLOCKED_MS)) return reportEscalate(s, task, "blocked", sessions, counts);
  return [];
}

export function plan({ on, cap, tasks, sessions, agents, skip, now, counts = {} }) {
  const byRef = new Map((tasks ?? []).map((t) => [t.ref, t]));

  // A lead whose terminal is gone past the start grace, while its goal is still doing, is dead
  // (crashed, not merely idle): forget it outright so the fallback resumes a fresh one, rather
  // than leaving a stale record that blocks the resume check forever.
  const deadLeadRefs = new Set();
  for (const s of sessions) {
    if (s.role !== "lead") continue;
    const task = byRef.get(s.ref);
    if (!task || task.status !== "doing") continue;
    const agent = agentOf(agents, s.terminal);
    const starting = !agent && s.started != null && now - s.started < START_GRACE_MS;
    if (!agent && !starting) deadLeadRefs.add(s.ref);
  }
  // "Has a live lead" checks (ask routing, resume gating) ignore a lead already forgotten this pass.
  const liveSessions = sessions.filter((s) => !(s.role === "lead" && deadLeadRefs.has(s.ref)));

  const actions = [];
  let live = 0;
  for (const s of sessions) {
    if (s.role === "lead" && deadLeadRefs.has(s.ref)) {
      actions.push({ kind: "forget", session: s });
      continue;
    }
    const task = byRef.get(s.ref);
    const agent = agentOf(agents, s.terminal);
    const starting = !agent && s.started != null && now - s.started < START_GRACE_MS;
    if (agent || starting) live++;
    // A fresh session isn't listed by agents() until it reports a status.
    if (starting) continue;
    actions.push(...look(s, task, agent, now, liveSessions, counts));
  }

  const list = tasks ?? [];

  // Beyond 15 tasks under a goal, the engine escalates the goal instead of letting its lead add more.
  const childCounts = new Map();
  for (const t of list) {
    const gid = goalOf(t);
    if (gid !== null) childCounts.set(gid, (childCounts.get(gid) ?? 0) + 1);
  }
  for (const g of list) {
    if (g.tags.includes("goal") && g.status === "doing" && !g.escalated && (childCounts.get(g.id) ?? 0) > Math.max(MAX_GOAL_TASKS, counts[g.ref]?.tooMany ?? 0)) {
      actions.push({ kind: "too-many", goal: g, count: childCounts.get(g.id) });
    }
  }

  // A worker's `ask` on a plain task, or on a goal task whose goal has no lead, goes to you.
  for (const t of list) {
    if (t.status !== "review" || t.escalated || !t.tags.includes("ask")) continue;
    const gid = goalOf(t);
    if (gid !== null && hasLiveLead(liveSessions, gid)) continue;
    actions.push({ kind: "route", task: t });
  }

  // Kanzo's update_task replaces every tag, so a lead finishing its goal can drop `goal` (seen
  // live), which hides the finished goal from Needs you. Put it back.
  for (const t of list) {
    if (t.status === "review" && t.tags.includes("finished") && !t.tags.includes("goal")) actions.push({ kind: "tag", task: t, add: ["goal"] });
  }

  if (!on || tasks === null) return actions;

  const taken = new Set([...sessions.map((s) => s.ref), ...skip]);

  // Reviews first.
  const reviews = list
    .filter((t) => t.status === "review" && !t.escalated && !t.tags.includes("ask") && !t.tags.includes("merge")
      && !t.tags.includes("reviewing") && !t.tags.includes("goal") && !taken.has(t.ref))
    .sort(order);
  for (const task of reviews) {
    if (live >= cap) break;
    actions.push({ kind: "start", task, role: "reviewer" }, { kind: "tag", task, add: ["reviewing"] });
    taken.add(task.ref);
    live++;
  }

  // Then workers (a task back from review for the 3rd time escalates instead of restarting).
  let anyReady = false;
  const ready = list
    .filter((t) => t.status === "todo" && !t.human && t.waiting.length === 0 && !t.tags.includes("goal") && !taken.has(t.ref))
    .sort(order);
  for (const task of ready) {
    if ((counts[task.ref]?.rounds ?? 0) >= 3) {
      actions.push({ kind: "escalate-task", task, reason: "rounds" });
      taken.add(task.ref);
      continue;
    }
    anyReady = true;
    if (live >= cap) continue;
    actions.push({ kind: "start", task, role: "worker" });
    taken.add(task.ref);
    live++;
  }

  // Then leads. Goals already doing without a live lead are resumed first (the Plan fallback),
  // within the cap and leadCap but not gated by "nothing ready" (ruling: stop now keeps goals open).
  let leadCount = liveSessions.filter((s) => s.role === "lead").length;
  const cp = leadCap(cap);
  const doingGoals = list
    .filter((t) => t.tags.includes("goal") && t.status === "doing" && !hasLiveLead(liveSessions, t.id) && !taken.has(t.ref))
    .sort(order);
  for (const goal of doingGoals) {
    if (live >= cap || leadCount >= cp) break;
    actions.push({ kind: "start", task: goal, role: "lead", resume: true });
    taken.add(goal.ref);
    live++;
    leadCount++;
  }

  // New leads for queued goals only fill a slot left free after reviews and workers.
  if (!anyReady) {
    const queued = list.filter((t) => t.tags.includes("goal") && t.status === "todo" && !taken.has(t.ref)).sort(order);
    for (const goal of queued) {
      if (live >= cap || leadCount >= cp) break;
      actions.push({ kind: "start", task: goal, role: "lead" });
      taken.add(goal.ref);
      live++;
      leadCount++;
    }
  }

  return actions;
}
