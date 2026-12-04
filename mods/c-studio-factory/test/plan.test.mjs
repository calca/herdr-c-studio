import { test } from "node:test";
import assert from "node:assert/strict";
import { plan } from "../plan.js";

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

test("human, waiting, goal, skipped and already-running tasks are not taken", () => {
  const running = sess(5);
  const out = plan(state({
    cap: 9, skip: ["p#4"], sessions: [running], agents: { t5: working },
    tasks: [task(1, { human: true }), task(2, { waiting: [7] }), task(3, { tags: ["goal"] }), task(4), task(5)],
  }));
  assert.deepEqual(out, []);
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
