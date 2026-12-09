import { test } from "node:test";
import assert from "node:assert/strict";
import { agentMap, escalationComment, buildSession, parseDo, findTab, buildStatus, boardOf, doneOf, worktreeRoot, withoutSession, sameSession, tabName, nextCounts, deliver, withoutRequests, freshTags } from "../engine.js";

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
test("buildStatus reports toMerge, goals and leadCap, replacing review/reviews/doing", () => {
  const tasks = [{ ref: "p#2", id: 2, title: "T", status: "review", escalated: true, tags: ["merge"], waiting: [], priority: 2, position: 0 }];
  const out = buildStatus({ on: true, sessions: [s], cap: 2, tasks, error: undefined, stats: { "p#2": { added: 3, removed: 1, files: 1 } }, summaries: { "p#2": "Done" }, results: { x: { ok: true } } });
  assert.deepEqual(out, {
    on: true, running: 1, cap: 2, toMerge: 1, error: null, loaded: true, ready: null, goals: [], leadCap: 1, results: { x: { ok: true } },
    queue: [], working: [{ ref: "p#1", id: undefined, title: "p#1", role: undefined, terminal: null }],
    merge: [{ ref: "p#2", id: 2, title: "T", summary: "Done", stats: { added: 3, removed: 1, files: 1 } }],
    needs: [], done: [],
  });
  assert.ok(!("review" in out) && !("reviews" in out) && !("doing" in out));
  assert.equal(buildStatus({ on: false, sessions: [], cap: 3, tasks: null }).toMerge, 0);
  assert.equal(buildStatus({ on: false, sessions: [], cap: 3, tasks: null }).loaded, false);
  assert.equal(out.loaded, true);
  assert.deepEqual(buildStatus({ on: false, sessions: [], cap: 3, tasks: null, ready: { ok: false, why: "Pick a Kanzo project" } }).ready, { ok: false, why: "Pick a Kanzo project" });
});
test("boardOf splits the project into needs-you, queue, working, review (merge) and done", () => {
  const t = (id, more) => ({ id, ref: `p#${id}`, title: `T${id}`, status: "todo", human: false, escalated: false, waiting: [], tags: [], priority: 2, position: id, ...more });
  const tasks = [t(1), t(2, { waiting: [1] }), t(3, { priority: 1 }), t(4, { human: true }), t(5, { tags: ["goal"] }), t(6, { status: "doing" }), t(7),
    t(8, { status: "review", escalated: true, tags: ["merge"] }), t(9, { status: "review", escalated: true }), t(10, { status: "done", escalated: true }), t(11, { human: true, waiting: [1] })];
  const b = boardOf(tasks, [{ ref: "p#7", id: 7, role: "worker", terminal: "t7" }]);
  assert.deepEqual(b.queue.map((q) => q.ref), ["p#3", "p#1", "p#2"]);
  assert.deepEqual(b.merge.map((q) => q.ref), ["p#8"]);
  assert.deepEqual(b.needs.map((q) => q.ref), ["p#9"]);
  assert.deepEqual(b.working, [{ ref: "p#7", id: 7, title: "T7", role: "worker", terminal: "t7" }]);
  assert.equal(b.toMerge, 1);
  assert.deepEqual(b.queue[2], { ref: "p#2", id: 2, title: "T2", human: false, escalated: false, waiting: [1] });
  assert.equal(boardOf(Array.from({ length: 12 }, (_, i) => t(i + 1)), []).queue.length, 8);
  assert.deepEqual(boardOf(null, []), { needs: [], queue: [], working: [], merge: [], done: [], toMerge: 0 });
});
test("doneOf: done tasks closed in the last 24 h, newest first, at most 8, goals left out", () => {
  const now = Date.parse("2026-12-07T12:00:00Z");
  const hoursAgo = (h) => new Date(now - h * 3600 * 1000).toISOString();
  const t = (id, more) => ({ id, ref: `p#${id}`, title: `T${id}`, status: "done", tags: [], updatedAt: hoursAgo(1), ...more });
  const out = doneOf([t(1, { updatedAt: hoursAgo(5) }), t(2, { updatedAt: hoursAgo(1) }), t(3, { updatedAt: hoursAgo(25) }), t(4, { tags: ["goal"] }),
    t(5, { status: "review" }), t(6, { updatedAt: null }), t(7, { updatedAt: hoursAgo(23) })], now);
  assert.deepEqual(out.map((q) => q.ref), ["p#2", "p#1", "p#7"]);
  assert.deepEqual(out[0], { ref: "p#2", id: 2, title: "T2", at: hoursAgo(1) });
  assert.equal(doneOf(Array.from({ length: 12 }, (_, i) => t(i + 1)), now).length, 8);
  assert.deepEqual(doneOf(null, now), []);
  assert.deepEqual(boardOf([t(1)], [], {}, {}, now).done.map((q) => q.ref), ["p#1"]);
});
test("merge column holds approved tasks with stats", () => {
  const t = { id: 2, ref: "p#2", title: "T2", status: "review", escalated: true, tags: ["merge"], waiting: [], priority: 2, position: 0, human: false };
  const b = boardOf([t], [], { "p#2": { added: 10, removed: 4, files: 2 } }, { "p#2": "First line" });
  assert.deepEqual(b.merge, [{ ref: "p#2", id: 2, title: "T2", summary: "First line", stats: { added: 10, removed: 4, files: 2 } }]);
  // No stats or summary yet: the card still shows, with nothing to show for them.
  const b2 = boardOf([t], [], {}, {});
  assert.deepEqual(b2.merge, [{ ref: "p#2", id: 2, title: "T2", summary: null, stats: null }]);
});
test("needs says who asks", () => {
  const t = (id, tags, more) => ({ id, ref: `p#${id}`, title: `T${id}`, status: "review", escalated: true, tags, waiting: [], priority: 2, position: id, human: false, ...more });
  const tasks = [
    t(1, ["lead"]), // a goal's child task escalated by the lead
    t(2, ["factory"]), // the engine's own escalation
    t(3, []), // the worker simply asked (default)
    t(4, ["goal", "factory"]), // a goal escalated for another reason (not finished)
    t(5, ["goal", "finished"]), // a finished goal
    t(6, ["merge"]), // waiting for merge, not a need
  ];
  const b = boardOf(tasks, []);
  assert.deepEqual(b.needs, [
    { ref: "p#1", id: 1, title: "T1", from: "lead" },
    { ref: "p#2", id: 2, title: "T2", from: "factory" },
    { ref: "p#3", id: 3, title: "T3", from: "worker" },
    { ref: "p#4", id: 4, title: "T4", from: "factory", goal: true },
    { ref: "p#5", id: 5, title: "T5", from: "lead", goal: true, finished: true },
  ]);
});
test("goals with progress and lead cap are in buildStatus", () => {
  const goal = { id: 9, ref: "p#9", title: "G", status: "doing", tags: ["goal"], escalated: false, waiting: [], priority: 2, position: 0, human: true };
  const child = { id: 10, ref: "p#10", title: "C", status: "done", tags: ["g9"], escalated: false, waiting: [], priority: 2, position: 1, human: false };
  const out = buildStatus({ on: true, sessions: [], cap: 3, tasks: [goal, child] });
  assert.deepEqual(out.goals, [{ ref: "p#9", id: 9, title: "G", state: "running", done: 1, total: 1 }]);
  assert.equal(out.leadCap, 2);
});
test("working lists roles for every live session", () => {
  const tasks = [{ id: 1, ref: "p#1", title: "T1", status: "doing", tags: [], escalated: false, waiting: [], priority: 2, position: 0, human: false }];
  const sessions = [{ ref: "p#1", id: 1, role: "worker", terminal: "t1" }, { ref: "p#2", id: 2, role: "reviewer", terminal: "t2" }, { ref: "p#3", id: 3, role: "lead", terminal: null }];
  const b = boardOf(tasks, sessions);
  assert.deepEqual(b.working, [
    { ref: "p#3", id: 3, title: "p#3", role: "lead", terminal: null, g: 3 },
    { ref: "p#1", id: 1, title: "T1", role: "worker", terminal: "t1" },
    { ref: "p#2", id: 2, title: "p#2", role: "reviewer", terminal: "t2" },
  ]);
});
test("cards of a goal's tasks carry the goal id (g) in every column; others don't", () => {
  const now = Date.parse("2026-12-07T12:00:00Z");
  const t = (id, more) => ({ id, ref: `p#${id}`, title: `T${id}`, status: "todo", human: false, escalated: false, waiting: [], tags: ["g9"], priority: 2, position: id, updatedAt: new Date(now - 3600000).toISOString(), ...more });
  const tasks = [t(1), t(2, { status: "doing" }), t(3, { status: "review", escalated: true, tags: ["g9", "merge"] }), t(4, { status: "review", escalated: true, tags: ["g9"] }), t(5, { status: "done" }), t(6, { tags: [] })];
  const b = boardOf(tasks, [{ ref: "p#2", id: 2, role: "worker", terminal: "t2" }, { ref: "p#9", id: 9, role: "lead", goal: 9, terminal: "t9" }], {}, {}, now);
  assert.deepEqual([b.queue, b.merge, b.needs, b.done].map((c) => c.map((x) => x.g)), [[9, undefined], [9], [9], [9]]);
  assert.deepEqual(b.working.map((w) => [w.role, w.g]), [["lead", 9], ["worker", 9]]);
  assert.ok(!("g" in b.queue[1]));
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

test("freshTags drops last round's ask/lead/factory/reviewing/merge, null when nothing to drop", () => {
  assert.deepEqual(freshTags(["g39", "ask", "lead"]), ["g39"]);
  assert.deepEqual(freshTags(["factory", "reviewing", "merge"]), []);
  assert.equal(freshTags(["g39", "bug"]), null);
  assert.equal(freshTags(undefined), null);
});

test("nextCounts records the task count a goal was escalated at and keeps it", () => {
  const goal = { ref: "p#9" };
  const a = nextCounts({}, null, [], [{ kind: "too-many", goal, count: 16 }]);
  assert.equal(a["p#9"].tooMany, 16);
  assert.equal(nextCounts(a, null, [], [])["p#9"].tooMany, 16);
});
