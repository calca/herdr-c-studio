import { test } from "node:test";
import assert from "node:assert/strict";
import { agentMap, escalationComment, buildSession, parseDo, findTab, buildStatus, worktreeRoot, withoutSession } from "../engine.js";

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
  assert.deepEqual(buildStatus({ on: true, sessions: [s], cap: 2, tasks: [{ status: "review" }, { status: "todo" }], error: undefined }), { on: true, running: 1, cap: 2, review: 1, error: null });
  assert.equal(buildStatus({ on: false, sessions: [], cap: 3, tasks: null }).review, 0);
});
test("worktreeRoot", () => {
  assert.equal(worktreeRoot(null, "/Users/a"), "/Users/a/.herdr/worktrees");
  assert.equal(worktreeRoot('{"worktrees":{"directory":"/x/y/"}}', "/Users/a"), "/x/y");
  assert.throws(() => worktreeRoot('{"worktrees":{"directory":"rel"}}', "/Users/a"));
});
test("withoutSession", () => {
  assert.deepEqual(withoutSession([s, { ref: "p#2" }], s), [{ ref: "p#2" }]);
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
