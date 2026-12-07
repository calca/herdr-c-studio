import { test } from "node:test";
import assert from "node:assert/strict";
import { plan } from "../plan.js";
import { leadCap } from "../goals.js";

const NOW = 1_000_000;
const task = (id, f = {}) => ({
  id, ref: `p#${id}`, project: "p", title: `t${id}`, status: "todo", tags: [], human: false,
  escalated: false, priority: 2, position: 0, waiting: [], ...f,
});
const sess = (id, f = {}) => ({
  ref: `p#${id}`, id, role: "worker", terminal: `t${id}`, tab: `tab${id}`, worktree: "/w", branch: "b", started: 0, ...f,
});
const state = (f = {}) => ({ on: true, cap: 2, tasks: [], sessions: [], agents: {}, skip: [], now: NOW, ...f });
const working = { status: "working", since: NOW };

test("off: no starts, sessions still looked after", () => {
  const s = sess(1);
  const out = plan(state({
    on: false, tasks: [task(1, { status: "review" }), task(2)], sessions: [s],
    agents: { t1: { status: "idle", since: NOW } },
  }));
  assert.deepEqual(out, [{ kind: "close", session: s }]);
});

test("starts ready tasks by priority then position up to the cap", () => {
  const out = plan(state({ tasks: [task(1, { priority: 2, position: 1 }), task(2, { priority: 0, position: 5 }), task(3, { priority: 1, position: 2 })] }));
  assert.deepEqual(out.map((a) => [a.kind, a.task.id]), [["start", 2], ["start", 3]]);
});

test("running sessions count against the cap", () => {
  const ids = [1, 2, 3];
  const out = plan(state({
    cap: 3, tasks: [...ids.map((i) => task(i, { status: "doing" })), task(9)],
    sessions: ids.map((i) => sess(i)), agents: Object.fromEntries(ids.map((i) => [`t${i}`, working])),
  }));
  assert.deepEqual(out, []);
});

test("human, waiting, goal, skipped and already-running tasks are not taken as workers", () => {
  const running = sess(5);
  const goal = task(3, { tags: ["goal"] });
  const out = plan(state({
    cap: 9, skip: ["p#4"], sessions: [running], agents: { t5: working },
    tasks: [task(1, { human: true }), task(2, { waiting: [7] }), goal, task(4), task(5)],
  }));
  // Nothing is ready for a worker, so (per the new scheduling) the only queued goal gets a lead.
  assert.deepEqual(out, [{ kind: "start", task: goal, role: "lead" }]);
});

test("tasks in doing the factory didn't start are left alone", () => {
  assert.deepEqual(plan(state({ tasks: [task(1, { status: "doing" })] })), []);
  const out = plan(state({ cap: 1, tasks: [task(1, { status: "doing" }), task(2)] }));
  assert.deepEqual(out.map((a) => a.task.id), [2]);
});

test("no board, no actions", () => {
  assert.deepEqual(plan(state({ tasks: null, sessions: [sess(1)] })).filter((a) => a.kind === "start"), []);
  assert.deepEqual(plan(state({ tasks: null })), []);
});

test("a task moved out of doing closes its tab only when the agent stops working", () => {
  const s = sess(1);
  const base = { on: false, tasks: [task(1, { status: "review" })], sessions: [s] };
  assert.deepEqual(plan(state({ ...base, agents: { t1: working } })), []);
  assert.deepEqual(plan(state({ ...base, agents: { t1: { status: "idle", since: NOW } } })), [{ kind: "close", session: s }]);
});

test("a task gone from the board or a lost terminal is forgotten", () => {
  const s = sess(1);
  assert.deepEqual(plan(state({ on: false, tasks: [], sessions: [s] })), [{ kind: "close", session: s }, { kind: "forget", session: s }]);
});

test("a worker that stopped without finishing goes to you", () => {
  const s = sess(1);
  const at = (since) => plan(state({ on: false, tasks: [task(1, { status: "doing" })], sessions: [s], agents: { t1: { status: "idle", since } } }));
  assert.deepEqual(at(NOW - 120000), [{ kind: "escalate", session: s, reason: "idle" }]);
  assert.deepEqual(at(NOW - 119999), []);
});

test("a worker blocked for 10 minutes goes to you", () => {
  const s = sess(1);
  const out = plan(state({ on: false, tasks: [task(1, { status: "doing" })], sessions: [s], agents: { t1: { status: "blocked", since: NOW - 600000 } } }));
  assert.deepEqual(out, [{ kind: "escalate", session: s, reason: "blocked" }]);
});

test("a worker whose terminal is gone goes to you", () => {
  const s = sess(1);
  const out = plan(state({ on: false, tasks: [task(1, { status: "doing" })], sessions: [s] }));
  assert.deepEqual(out, [{ kind: "escalate", session: s, reason: "stopped" }]);
});

test("a session whose task left doing but whose agent is live still occupies a slot", () => {
  const out = plan(state({
    cap: 1, tasks: [task(1, { status: "review" }), task(2)], sessions: [sess(1)], agents: { t1: working },
  }));
  assert.deepEqual(out, []);
});

test("an idle or blocked agent with unknown age is not escalated", () => {
  const s = sess(1);
  for (const status of ["idle", "done", "blocked"]) {
    const out = plan(state({ on: false, tasks: [task(1, { status: "doing" })], sessions: [s], agents: { t1: { status, since: null } } }));
    assert.deepEqual(out, []);
  }
});

test("start-up grace: a new session without an agent does nothing and holds its slot", () => {
  const s = sess(1, { started: NOW - 30_000 });
  const out = plan(state({ cap: 1, tasks: [task(1, { status: "doing" }), task(2)], sessions: [s] }));
  assert.deepEqual(out, []);
});

test("start-up grace also silences close/forget for a session without an agent", () => {
  const s = sess(1, { started: NOW - 30_000 });
  assert.deepEqual(plan(state({ tasks: [task(1, { status: "review" })], sessions: [s] })), []);
});

test("after the grace period a session without an agent is escalated as stopped", () => {
  const s = sess(1, { started: NOW - 60_000 });
  const out = plan(state({ tasks: [task(1, { status: "doing" })], sessions: [s] }));
  assert.deepEqual(out, [{ kind: "escalate", session: s, reason: "stopped" }]);
});

test("a remote terminal with the same id does not keep a local session alive", () => {
  const out = plan(state({ tasks: [task(1, { status: "doing" })], sessions: [sess(1)], agents: { "m/t1": working } }));
  assert.deepEqual(out.map((a) => [a.kind, a.reason]), [["escalate", "stopped"]]);
});

test("review starts before workers", () => {
  const out = plan(state({ cap: 1, tasks: [task(1, { status: "review" }), task(2)] }));
  assert.deepEqual(out.map((a) => a.kind), ["start", "tag"]);
  assert.equal(out[0].role, "reviewer");
});

test("reviewer start tags reviewing", () => {
  const t = task(1, { status: "review" });
  const out = plan(state({ tasks: [t] }));
  assert.deepEqual(out, [{ kind: "start", task: t, role: "reviewer" }, { kind: "tag", task: t, add: ["reviewing"] }]);
});

test("lead starts only when nothing ready and a slot is free", () => {
  const goal = task(9, { tags: ["goal"], status: "todo" });
  const busy = plan(state({ cap: 2, tasks: [task(1), goal] }));
  assert.deepEqual(busy.filter((a) => a.role === "lead"), []);
  const free = plan(state({ cap: 2, tasks: [goal] }));
  assert.deepEqual(free, [{ kind: "start", task: goal, role: "lead" }]);
});

test("at most leadCap leads start for queued goals", () => {
  const goals = [1, 2, 3].map((i) => task(10 + i, { tags: ["goal"], status: "todo", priority: i }));
  const out = plan(state({ cap: 4, tasks: goals }));
  assert.equal(out.filter((a) => a.role === "lead").length, leadCap(4));
});

test("cap 1 never starts a lead", () => {
  const goal = task(9, { tags: ["goal"], status: "todo" });
  const out = plan(state({ cap: 1, tasks: [goal] }));
  assert.deepEqual(out.filter((a) => a.role === "lead"), []);
});

test("idle lead is not escalated", () => {
  const s = sess(9, { role: "lead", goal: 9 });
  const out = plan(state({
    tasks: [task(9, { tags: ["goal"], status: "doing" })], sessions: [s],
    agents: { t9: { status: "idle", since: NOW - 999_999 } },
  }));
  assert.deepEqual(out, []);
});

test("blocked lead escalates its goal", () => {
  const s = sess(9, { role: "lead", goal: 9 });
  const out = plan(state({
    tasks: [task(9, { tags: ["goal"], status: "doing" })], sessions: [s],
    agents: { t9: { status: "blocked", since: NOW - 600000 } },
  }));
  assert.deepEqual(out, [{ kind: "escalate-goal", session: s }]);
});

test("goal gone closes its lead", () => {
  const s = sess(9, { role: "lead", goal: 9 });
  const out = plan(state({ tasks: [], sessions: [s] }));
  assert.deepEqual(out, [{ kind: "close", session: s }, { kind: "forget", session: s }]);
});

test("finished goal closes its lead once idle", () => {
  const s = sess(9, { role: "lead", goal: 9 });
  const out = plan(state({
    tasks: [task(9, { tags: ["goal", "finished"], status: "review", escalated: true })], sessions: [s],
    agents: { t9: { status: "idle", since: NOW } },
  }));
  assert.deepEqual(out, [{ kind: "close", session: s }]);
});

test("a goal escalated for other reasons keeps its lead session", () => {
  const s = sess(9, { role: "lead", goal: 9 });
  const out = plan(state({
    tasks: [task(9, { tags: ["goal"], status: "review", escalated: true })], sessions: [s],
    agents: { t9: { status: "idle", since: NOW } },
  }));
  assert.deepEqual(out, []);
});

test("resume lead once after stop now, then not again", () => {
  const goal = task(9, { tags: ["goal"], status: "doing" });
  const out = plan(state({ tasks: [goal], sessions: [] }));
  assert.deepEqual(out, [{ kind: "start", task: goal, role: "lead", resume: true }]);
  const s = sess(9, { role: "lead", goal: 9 });
  const again = plan(state({ tasks: [goal], sessions: [s], agents: { t9: { status: "working", since: NOW } } }));
  assert.deepEqual(again.filter((a) => a.kind === "start"), []);
});

test("resume leads come before queued goals, within leadCap", () => {
  const doingGoal = task(9, { tags: ["goal"], status: "doing" });
  const queuedGoal = task(10, { tags: ["goal"], status: "todo" });
  const out = plan(state({ cap: 2, tasks: [doingGoal, queuedGoal] }));
  assert.deepEqual(out, [{ kind: "start", task: doingGoal, role: "lead", resume: true }]);
});

test("stuck goal task asks the lead first, then escalates", () => {
  const w = sess(1, { role: "worker" });
  const ld = sess(9, { role: "lead", goal: 9 });
  const tasks = [task(1, { status: "doing", tags: ["g9"] }), task(9, { tags: ["goal"], status: "doing" })];
  const agents = { t1: { status: "idle", since: NOW - 120000 }, t9: { status: "working", since: NOW } };
  const first = plan(state({ tasks, sessions: [w, ld], agents, counts: {} }));
  assert.deepEqual(first, [{ kind: "ask", session: w, reason: "idle" }]);
  const second = plan(state({ tasks, sessions: [w, ld], agents, counts: { "p#1": { stuck: 1 } } }));
  assert.deepEqual(second, [{ kind: "escalate", session: w, reason: "idle" }]);
});

test("a stuck plain task escalates without a lead to ask", () => {
  const w = sess(1, { role: "worker" });
  const out = plan(state({
    tasks: [task(1, { status: "doing" })], sessions: [w], agents: { t1: { status: "idle", since: NOW - 120000 } },
  }));
  assert.deepEqual(out, [{ kind: "escalate", session: w, reason: "idle" }]);
});

test("third review round escalates instead of restarting", () => {
  const t = task(1, { status: "todo" });
  const out = plan(state({ tasks: [t], counts: { "p#1": { rounds: 3 } } }));
  assert.deepEqual(out, [{ kind: "escalate-task", task: t, reason: "rounds" }]);
});

test("plain task's ask is routed to you", () => {
  const t = task(1, { status: "review", tags: ["ask"] });
  const out = plan(state({ tasks: [t] }));
  assert.deepEqual(out, [{ kind: "route", task: t }]);
});

test("goal task's ask with a live lead is not routed", () => {
  const ld = sess(9, { role: "lead", goal: 9 });
  const t = task(1, { status: "review", tags: ["g9", "ask"] });
  const out = plan(state({ tasks: [t], sessions: [ld], agents: { t9: { status: "working", since: NOW } } }));
  assert.deepEqual(out.filter((a) => a.kind === "route"), []);
});

test("goal task's ask without a lead is routed", () => {
  const t = task(1, { status: "review", tags: ["g9", "ask"] });
  const out = plan(state({ tasks: [t] }));
  assert.deepEqual(out.filter((a) => a.kind === "route"), [{ kind: "route", task: t }]);
});

test("more than 15 goal tasks escalates the goal", () => {
  const goal = task(9, { tags: ["goal"], status: "doing" });
  const children = Array.from({ length: 16 }, (_, i) => task(100 + i, { tags: ["g9"], status: "todo" }));
  const out = plan(state({ cap: 20, tasks: [goal, ...children] }));
  assert.ok(out.some((a) => a.kind === "too-many" && a.goal === goal));
});

test("on=false starts no role, including leads, but leaves live leads alone", () => {
  const goal = task(9, { tags: ["goal"], status: "todo" });
  const out = plan(state({ on: false, tasks: [goal] }));
  assert.deepEqual(out.filter((a) => a.kind === "start"), []);
});

test("an already-escalated goal is not escalated again", () => {
  const s = sess(9, { role: "lead", goal: 9 });
  const out = plan(state({
    tasks: [task(9, { tags: ["goal"], status: "review", escalated: true })], sessions: [s],
    agents: { t9: { status: "blocked", since: NOW - 600000 } },
  }));
  assert.deepEqual(out, []);
});

test("an escalated goal with too many children is not flagged again", () => {
  const goal = task(9, { tags: ["goal"], status: "review", escalated: true });
  const children = Array.from({ length: 16 }, (_, i) => task(100 + i, { tags: ["g9"], status: "todo" }));
  const out = plan(state({ cap: 20, tasks: [goal, ...children] }));
  assert.deepEqual(out.filter((a) => a.kind === "too-many"), []);
});

test("a lead past the start grace with no agent is forgotten, then resumed next pass", () => {
  const s = sess(9, { role: "lead", goal: 9, started: NOW - 60_000 });
  const goal = task(9, { tags: ["goal"], status: "doing" });
  const out = plan(state({ tasks: [goal], sessions: [s], agents: {} }));
  assert.deepEqual(out, [{ kind: "forget", session: s }]);
  const again = plan(state({ tasks: [goal], sessions: [] }));
  assert.deepEqual(again, [{ kind: "start", task: goal, role: "lead", resume: true }]);
});

test("a lead within the start grace with no agent is left alone", () => {
  const s = sess(9, { role: "lead", goal: 9, started: NOW - 30_000 });
  const goal = task(9, { tags: ["goal"], status: "doing" });
  const out = plan(state({ tasks: [goal], sessions: [s], agents: {} }));
  assert.deepEqual(out, []);
});

test("a finished goal that lost its goal tag gets it back, even when off", () => {
  const g = task(5, { status: "review", escalated: true, human: true, tags: ["finished"] });
  for (const on of [true, false]) assert.deepEqual(plan(state({ on, tasks: [g] })), [{ kind: "tag", task: g, add: ["goal"] }]);
  assert.deepEqual(plan(state({ tasks: [{ ...g, tags: ["goal", "finished"] }] })), []);
});

test("a goal moved back to doing is flagged again only when its tasks grew past the recorded count", () => {
  const goal = task(9, { tags: ["goal"], status: "doing" });
  const children = Array.from({ length: 16 }, (_, i) => task(100 + i, { tags: ["g9"], status: "todo" }));
  const counts = { [goal.ref]: { rounds: 0, stuck: 0, tooMany: 16 } };
  assert.deepEqual(plan(state({ cap: 20, tasks: [goal, ...children], counts })).filter((a) => a.kind === "too-many"), []);
  const more = [...children, task(200, { tags: ["g9"], status: "todo" })];
  assert.equal(plan(state({ cap: 20, tasks: [goal, ...more], counts })).find((a) => a.kind === "too-many").count, 17);
});
