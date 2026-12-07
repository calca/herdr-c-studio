import { test } from "node:test";
import assert from "node:assert/strict";
import { goalOf, goalsOf, leadCap, wakeups } from "../goals.js";

const task = (id, f = {}) => ({
  id, ref: `p#${id}`, project: "p", title: `t${id}`, status: "todo", tags: [], human: false,
  escalated: false, priority: 2, position: 0, waiting: [], ...f,
});
const lead = (goal) => ({
  ref: `p#${goal}`, id: goal, role: "lead", goal, terminal: `t${goal}`, tab: `tab${goal}`, worktree: "/w", branch: "b", started: 0,
});
const prevOf = (list) => new Map(list.map((t) => [t.ref, t]));

test("goalOf reads g tag", () => {
  assert.equal(goalOf(task(1, { tags: ["g33"] })), 33);
  assert.equal(goalOf(task(1, { tags: ["other", "g7"] })), 7);
  assert.equal(goalOf(task(1, { tags: ["other"] })), null);
  assert.equal(goalOf(task(1)), null);
});

test("goalsOf progress and states, ordered by priority then position", () => {
  const tasks = [
    task(2, { tags: ["goal"], title: "Add export", status: "doing", priority: 2, position: 0 }),
    task(1, { tags: ["goal"], title: "Add search", status: "todo", priority: 1, position: 0 }),
    task(3, { tags: ["goal", "finished"], title: "Add sync", status: "review", escalated: true, priority: 3, position: 0 }),
    task(4, { tags: ["goal"], title: "Add import", status: "review", escalated: true, priority: 4, position: 0 }),
    task(5, { tags: ["goal"], title: "Done goal", status: "done", priority: 0, position: 0 }),
    task(10, { tags: ["g2"], status: "done" }),
    task(11, { tags: ["g2"], status: "doing" }),
  ];
  assert.deepEqual(goalsOf(tasks), [
    { ref: "p#1", id: 1, title: "Add search", state: "queued", done: 0, total: 0 },
    { ref: "p#2", id: 2, title: "Add export", state: "running", done: 1, total: 2 },
    { ref: "p#3", id: 3, title: "Add sync", state: "finished", done: 0, total: 0 },
    { ref: "p#4", id: 4, title: "Add import", state: "waiting", done: 0, total: 0 },
  ]);
});

test("leadCap 1→0, 2→1, 3→2, 5→2", () => {
  assert.equal(leadCap(1), 0);
  assert.equal(leadCap(2), 1);
  assert.equal(leadCap(3), 2);
  assert.equal(leadCap(5), 2);
});

test("wakeups: a worker's question wakes the lead", () => {
  const before = [task(1, { tags: ["g5"], status: "doing" })];
  const after = [task(1, { tags: ["g5", "ask"], status: "review", comment: "Which auth lib?\nmore detail" })];
  const out = wakeups(prevOf(before), after, [lead(5)]);
  assert.deepEqual(out, [{ goal: 5, text: "#1 asks: Which auth lib?" }]);
});

test("wakeups: falls back to the title when there is no comment", () => {
  const before = [task(1, { tags: ["g5"], status: "doing" })];
  const after = [task(1, { tags: ["g5", "ask"], status: "review", title: "t1" })];
  const out = wakeups(prevOf(before), after, [lead(5)]);
  assert.deepEqual(out, [{ goal: 5, text: "#1 asks: t1" }]);
});

test("wakeups: approved waits for merge", () => {
  const before = [task(1, { tags: ["g5", "reviewing"], status: "review" })];
  const after = [task(1, { tags: ["g5", "merge"], status: "review", escalated: true })];
  const out = wakeups(prevOf(before), after, [lead(5)]);
  assert.deepEqual(out, [{ goal: 5, text: "#1 approved, waiting for merge" }]);
});

test("wakeups: merged", () => {
  const before = [task(1, { tags: ["g5", "merge"], status: "review", escalated: true })];
  const after = [task(1, { tags: ["g5"], status: "done" })];
  const out = wakeups(prevOf(before), after, [lead(5)]);
  assert.deepEqual(out, [{ goal: 5, text: "#1 merged" }]);
});

test("wakeups: sent back by you after the merge gate", () => {
  const before = [task(1, { tags: ["g5", "merge"], status: "review", escalated: true })];
  const after = [task(1, { tags: ["g5"], status: "todo" })];
  const out = wakeups(prevOf(before), after, [lead(5)]);
  assert.deepEqual(out, [{ goal: 5, text: "#1 sent back by you" }]);
});

test("wakeups: answered by you", () => {
  const before = [task(1, { tags: ["g5"], status: "review", escalated: true })];
  const after = [task(1, { tags: ["g5"], status: "todo" })];
  const out = wakeups(prevOf(before), after, [lead(5)]);
  assert.deepEqual(out, [{ goal: 5, text: "#1 answered by you" }]);
});

test("wakeups: all tasks merged", () => {
  const before = [
    task(0, { tags: ["goal"], status: "doing" }),
    task(1, { tags: ["g0"], status: "doing" }),
    task(2, { tags: ["g0"], status: "done" }),
  ];
  const after = [
    task(0, { tags: ["goal"], status: "doing" }),
    task(1, { tags: ["g0"], status: "done" }),
    task(2, { tags: ["g0"], status: "done" }),
  ];
  const out = wakeups(prevOf(before), after, [lead(0)]);
  assert.deepEqual(out, [{ goal: 0, text: "#1 merged" }, { goal: 0, text: "all tasks merged" }]);
});

test("wakeups: you answered on the goal", () => {
  const before = [task(0, { tags: ["goal"], status: "review", escalated: true })];
  const after = [task(0, { tags: ["goal"], status: "doing" })];
  const out = wakeups(prevOf(before), after, [lead(0)]);
  assert.deepEqual(out, [{ goal: 0, text: "you answered on the goal" }]);
});

test("no wakeups for plain tasks", () => {
  const before = [task(1, { status: "doing" })];
  const after = [task(1, { status: "review", tags: ["ask"] })];
  assert.deepEqual(wakeups(prevOf(before), after, [lead(5)]), []);
});

test("no wakeups for a goal task whose goal has no lead", () => {
  const before = [task(1, { tags: ["g9"], status: "doing" })];
  const after = [task(1, { tags: ["g9", "ask"], status: "review" })];
  assert.deepEqual(wakeups(prevOf(before), after, []), []);
});

test("wakeups: a send-back carries the first line of your comment", () => {
  const before = [task(1, { tags: ["g5", "merge"], status: "review", escalated: true })];
  const after = [task(1, { tags: ["g5"], status: "todo", comment: "Keep it to two lines.\nThanks" })];
  assert.deepEqual(wakeups(prevOf(before), after, [lead(5)]), [{ goal: 5, text: "#1 sent back by you: Keep it to two lines." }]);
});

test("wakeups: a merge conflict is not 'sent back by you'", () => {
  const before = [task(1, { tags: ["g5", "merge"], status: "review", escalated: true })];
  const after = [task(1, { tags: ["g5", "factory"], status: "review", escalated: true })];
  assert.deepEqual(wakeups(prevOf(before), after, [lead(5)]), [{ goal: 5, text: "#1 has a merge conflict, waiting for you" }]);
});
