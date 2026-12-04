// The factory planner: a pure function from the current state to actions.
const IDLE_MS = 120_000;
const BLOCKED_MS = 600_000;
const START_GRACE_MS = 60_000;

// agents() addresses are `t7`, or `machine/t7` for another machine.
const sameTerminal = (address, terminal) =>
  Boolean(address) && (address === terminal || address.endsWith(`/${terminal}`));

function agentOf(agents, terminal) {
  const key = Object.keys(agents).find((k) => sameTerminal(k, terminal));
  return key === undefined ? null : agents[key];
}

const aged = (a, now, ms) => a.since != null && now - a.since >= ms;

function look(s, task, agent, now) {
  if (!task || task.status !== "doing") {
    if (!agent) return [{ kind: "close", session: s }, { kind: "forget", session: s }];
    return agent.status === "working" ? [] : [{ kind: "close", session: s }];
  }
  if (!agent) return [{ kind: "escalate", session: s, reason: "stopped" }];
  if ((agent.status === "idle" || agent.status === "done") && aged(agent, now, IDLE_MS)) return [{ kind: "escalate", session: s, reason: "idle" }];
  if (agent.status === "blocked" && aged(agent, now, BLOCKED_MS)) return [{ kind: "escalate", session: s, reason: "blocked" }];
  return [];
}

export function plan({ on, cap, tasks, sessions, agents, skip, now }) {
  const byRef = new Map((tasks ?? []).map((t) => [t.ref, t]));
  const actions = [];
  let live = 0;
  for (const s of sessions) {
    const task = byRef.get(s.ref);
    const agent = agentOf(agents, s.terminal);
    const starting = !agent && s.started != null && now - s.started < START_GRACE_MS;
    if (agent || starting) live++;
    // A fresh worker isn't listed by agents() until it reports a status.
    if (starting) continue;
    actions.push(...look(s, task, agent, now));
  }
  if (!on || tasks === null) return actions;

  const taken = new Set([...sessions.map((s) => s.ref), ...skip]);
  const ready = tasks
    .filter((t) => t.status === "todo" && !t.human && t.waiting.length === 0 && !t.tags.includes("goal") && !taken.has(t.ref))
    .sort((a, b) => a.priority - b.priority || a.position - b.position);
  for (const task of ready) {
    if (live >= cap) break;
    actions.push({ kind: "start", task });
    live++;
  }
  return actions;
}
