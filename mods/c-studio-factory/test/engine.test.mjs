import { test } from "node:test";
import assert from "node:assert/strict";
import { agentMap, escalationComment, buildSession, parseDo, findTab, buildStatus, boardOf, worktreeRoot, withoutSession, sameSession, tabName, nextCounts, deliver, withoutRequests } from "../engine.js";

const s = { ref: "p#1", branch: "factory/p-1", worktree: "/w/p/factory-p-1" };

test("agentMap keys by address", () => {
  assert.deepEqual(agentMap([{ address: "m/t7", status: "idle", since: 5, x: 1 }]), { "m/t7": { status: "idle", since: 5 } });
});
test("escalation comments", () => {
  assert.equal(escalationComment("stopped", s), "The factory's agent stopped without finishing. Its work is on branch factory/p-1 in /w/p/factory-p-1.");
  assert.match(escalationComment("idle", s), /^The factory's agent went quiet for 2 minutes without moving the task\. Its work is on branch/);
  assert.equal(escalationComment("blocked", s), "The factory's agent has been waiting for an answer for 10 minutes: look at tab p#1 · worker.");
});
test("buildSession", () => {
  assert.deepEqual(buildSession({ ref: "p#1", id: 1 }, { path: "/w", branch: "b" }, { tab: "x", terminal: "t1" }, 9),
    { ref: "p#1", id: 1, role: "worker", terminal: "t1", tab: "x", worktree: "/w", branch: "b", started: 9 });
});
test("buildSession for a lead records the goal id", () => {
  assert.deepEqual(buildSession({ ref: "p#5", id: 5 }, { path: "/w", branch: "b" }, { tab: "x", terminal: "t1" }, 9, "lead"),
    { ref: "p#5", id: 5, role: "lead", terminal: "t1", tab: "x", worktree: "/w", branch: "b", started: 9, goal: 5 });
});
test("tabName per role", () => {
  assert.equal(tabName({ ref: "p#1" }, "worker"), "p#1 · worker");
  assert.equal(tabName({ ref: "p#1" }, "review"), "p#1 · review");
  assert.equal(tabName({ ref: "p#1" }, "lead"), "p#1 · lead");
});
test("parseDo", () => {
  assert.deepEqual(parseDo({ code: 0, stdout: '{"tab":"a"}', stderr: "" }), { ok: true, data: { tab: "a" }, error: null });
  assert.equal(parseDo({ code: 1, stdout: '{"error":"no"}', stderr: "" }).error, "no");
  assert.equal(parseDo({ code: 0, stdout: '{"error":"no"}', stderr: "" }).ok, false);
  assert.equal(parseDo({ code: 2, stdout: "", stderr: "boom\n" }).error, "boom");
});
test("findTab", () => {
  assert.equal(findTab([{ terminal: "t1", tab: "a" }, { terminal: null, tab: "b" }], "t1"), "a");
  assert.equal(findTab([], "t1"), null);
});
test("buildStatus counts reviews and sessions", () => {
  assert.deepEqual(buildStatus({ on: true, sessions: [s], cap: 2, tasks: [{ ref: "p#2", id: 2, title: "T", status: "review", human: false, escalated: false, tags: [], waiting: [], priority: 2, position: 0 }], error: undefined }), { on: true, running: 1, cap: 2, review: 1, error: null, queue: [], reviews: [{ ref: "p#2", id: 2, title: "T", human: false, escalated: false, waiting: [] }], needs: [], doing: [] });
  assert.equal(buildStatus({ on: false, sessions: [], cap: 3, tasks: null }).review, 0);
});
test("boardOf splits the project into queue, review and needs-you", () => {
  const t = (id, more) => ({ id, ref: `p#${id}`, title: `T${id}`, status: "todo", human: false, escalated: false, waiting: [], tags: [], priority: 2, position: id, ...more });
  const tasks = [t(1), t(2, { waiting: [1] }), t(3, { priority: 1 }), t(4, { human: true }), t(5, { tags: ["goal"] }), t(6, { status: "doing" }), t(7),
    t(8, { status: "review" }), t(9, { status: "review", escalated: true }), t(10, { status: "done", escalated: true }), t(11, { human: true, waiting: [1] })];
  const b = boardOf(tasks, [{ ref: "p#7" }]);
  assert.deepEqual(b.queue.map((q) => q.ref), ["p#3", "p#1", "p#2"]);
  assert.deepEqual(b.reviews.map((q) => q.ref), ["p#8"]);
  assert.deepEqual(b.needs.map((q) => q.ref), ["p#9", "p#4"]);
  assert.deepEqual(b.doing.map((q) => q.ref), ["p#6"]);
  assert.deepEqual(b.queue[2], { ref: "p#2", id: 2, title: "T2", human: false, escalated: false, waiting: [1] });
  assert.equal(boardOf(Array.from({ length: 12 }, (_, i) => t(i + 1)), []).queue.length, 8);
  assert.deepEqual(boardOf(null, []), { queue: [], reviews: [], needs: [], doing: [] });
});
test("worktreeRoot", () => {
  assert.equal(worktreeRoot(null, "/Users/a"), "/Users/a/.herdr/worktrees");
  assert.equal(worktreeRoot('{"worktrees":{"directory":"/x/y/"}}', "/Users/a"), "/x/y");
  assert.throws(() => worktreeRoot('{"worktrees":{"directory":"rel"}}', "/Users/a"));
});
test("withoutSession", () => {
  assert.deepEqual(withoutSession([s, { ref: "p#2" }], s), [{ ref: "p#2" }]);
});
test("withoutSession keeps the other role", () => {
  const worker = { ref: "p#1", role: "worker" };
  const review = { ref: "p#1", role: "review" };
  assert.deepEqual(withoutSession([worker, review], worker), [review]);
  assert.ok(!sameSession(worker, review));
  assert.ok(sameSession(worker, { ...worker }));
});

import { graceSessions, restorable } from "../engine.js";
test("graceSessions delays judging sessions until the leader has led for a while", () => {
  const out = graceSessions([{ ref: "a", started: 10 }, { ref: "b", started: 500 }, { ref: "c" }], 100);
  assert.deepEqual(out.map((x) => x.started), [100, 500, 100]);
  const same = [{ ref: "a", started: 10 }];
  assert.equal(graceSessions(same, null), same);
});
test("restorable lists only sessions whose task is still in doing", () => {
  const tasks = [{ ref: "a", status: "doing" }, { ref: "b", status: "review" }];
  assert.deepEqual(restorable([{ ref: "a" }, { ref: "b" }, { ref: "c" }], tasks).map((x) => x.ref), ["a"]);
});

const T = (ref, status, tags = [], more = {}) => ({ ref, status, tags, ...more });
test("nextCounts counts review rounds", () => {
  const prev = new Map([["p#1", T("p#1", "review", ["reviewing"])], ["p#2", T("p#2", "review", [])]]);
  const tasks = [T("p#1", "todo"), T("p#2", "todo")];
  assert.deepEqual(nextCounts({ "p#1": { rounds: 1, stuck: 0 } }, prev, tasks, []), { "p#1": { rounds: 2, stuck: 0 } });
  assert.deepEqual(nextCounts({}, null, tasks, []), {});
});
test("nextCounts resets rounds when a task is handed back", () => {
  const out = nextCounts({ "p#1": { rounds: 3, stuck: 1 } }, null, [], [{ kind: "escalate-task", task: { ref: "p#1" }, reason: "rounds" }]);
  assert.deepEqual(out, { "p#1": { rounds: 0, stuck: 1 } });
});
test("nextCounts counts stuck", () => {
  const out = nextCounts({ "p#1": { rounds: 1, stuck: 0 } }, null, [], [
    { kind: "ask", session: { ref: "p#1" } }, { kind: "escalate", session: { ref: "p#2" } }, { kind: "close", session: { ref: "p#3" } }]);
  assert.deepEqual(out, { "p#1": { rounds: 1, stuck: 1 }, "p#2": { rounds: 0, stuck: 1 } });
});
test("deliver waits for an idle lead and joins lines", () => {
  const leads = [{ goal: 5, terminal: "t1" }, { goal: 6, terminal: "t2" }];
  const r = deliver({ 5: ["#1 merged", "#2 merged"], 6: ["x"], 7: ["y"] }, leads, { t1: { status: "idle" }, t2: { status: "working" } });
  assert.deepEqual(r.send, [{ terminal: "t1", text: "Factory update:\n#1 merged\n#2 merged" }]);
  assert.deepEqual(r.inbox, { 6: ["x"], 7: ["y"] });
});
test("deliver leaves the inbox of a working lead", () => {
  const inbox = { 5: ["a"] };
  const r = deliver(inbox, [{ goal: 5, terminal: "t1" }], { t1: { status: "working" } });
  assert.deepEqual(r, { send: [], inbox: { 5: ["a"] } });
  assert.deepEqual(deliver(inbox, [{ goal: 5, terminal: "t1" }], {}).send, []);
  assert.equal(deliver(inbox, [{ goal: 5, terminal: "t1" }], { t1: { status: "done" } }).send.length, 1);
});
test("withoutRequests removes by id", () => {
  assert.deepEqual(withoutRequests([{ id: "a" }, { id: "b" }], ["a"]), [{ id: "b" }]);
  assert.deepEqual(withoutRequests(undefined, ["a"]), []);
});
test("escalationComment names the session's role", () => {
  assert.match(escalationComment("blocked", { ...s, role: "lead" }), /tab p#1 · lead\.$/);
});
