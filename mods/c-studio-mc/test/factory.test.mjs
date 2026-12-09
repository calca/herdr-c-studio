import { test } from "node:test";
import assert from "node:assert/strict";
import { withRequest, workingNote, needsNote, boardSig, worktreeFolder, clickAction, panelRect, kanzoBase, taskUrl, relocate, buttonClick, boardUrl, spaceAccent, onColor, mergeBlocked, BOARD_COLUMNS, showDone, doneWidth, doneNote, leadNote, chipText, MERGE_RETRY_MS, noticeOf, switchState, switchClick, offDetail } from "../factory.js";

test("withRequest keeps the requests already there", () => {
  const theirs = { id: "a", kind: "merge", ref: "p#1" };
  assert.deepEqual(withRequest([theirs], { id: "b", kind: "goal" }), [theirs, { id: "b", kind: "goal" }]);
  assert.deepEqual(withRequest(undefined, { id: "b" }), [{ id: "b" }]);
});

test("workingNote says the role and how long", () => {
  const ago = () => "4m";
  assert.equal(workingNote("lead", 1, ago), "lead · listening");
  assert.equal(workingNote("worker", 1, ago), "worker · 4m");
  assert.equal(workingNote("reviewer", null, ago), "reviewer · starting");
});

test("needsNote says who asks", () => {
  assert.equal(needsNote({ from: "lead", goal: true, finished: true }), "goal finished");
  assert.equal(needsNote({ from: "lead" }), "from the lead");
  assert.equal(needsNote({ from: "factory", goal: true }), "from the factory");
  assert.equal(needsNote({ from: "worker" }), "asks");
});

test("boardSig ignores counters and results, not the columns", () => {
  const fs = { running: 1, results: {}, queue: [{ ref: "p#1" }], merge: [{ ref: "p#2", stats: { added: 1 } }] };
  assert.equal(boardSig(fs), boardSig({ ...fs, running: 2, results: { x: { ok: false } } }));
  assert.notEqual(boardSig(fs), boardSig({ ...fs, merge: [] }));
});

test("worktreeFolder matches the factory's worktree path", () => {
  assert.equal(worktreeFolder({ directory: undefined, home: "/Users/me", repo: "/Users/me/dev/demo/", project: "demo", id: 7 }),
    "/Users/me/.herdr/worktrees/demo/factory-demo-7");
  assert.equal(worktreeFolder({ directory: "/w/", home: "/h", repo: "/r/app", project: "p", id: 3 }), "/w/app/factory-p-3");
});

test("panelRect lines the Tasks window up with Mission Control's panel", () => {
  assert.deepEqual(panelRect(1600, 1000), { x: 1220, y: 68, width: 368, height: 920 });
  assert.deepEqual(panelRect(undefined, 40), { x: -380, y: 68, width: 368, height: 0 });
});

test("clickAction opens the panel when wide, else the session, else Kanzo", () => {
  assert.equal(clickAction({ width: 1600, agent: null }), "panel");
  assert.equal(clickAction({ width: 1100, agent: { address: "t1" } }), "session");
  assert.equal(clickAction({ width: 1100, agent: null }), "kanzo");
  assert.equal(clickAction({ width: undefined, agent: null }), "kanzo");
});

test("kanzoBase reads the port and taskUrl uses the board's route", () => {
  assert.equal(kanzoBase('# x\nport = 5151\nlisten = "127.0.0.1"'), "http://localhost:5151");
  assert.equal(kanzoBase(null), "http://localhost:4242");
  assert.equal(taskUrl("http://localhost:4242/", "factory-demo", 29), "http://localhost:4242/#factory-demo/29");
});

test("the board reads Needs you, Queue, Working, Review, Done", () => {
  assert.deepEqual(BOARD_COLUMNS, ["needs", "queue", "working", "merge", "done"]);
});

test("a task that left Review for Done is followed into Done", () => {
  const sel = { ref: "p#1", id: 1, title: "T", column: "merge", role: null };
  assert.equal(relocate(sel, { merge: [], done: [{ ref: "p#1", title: "T" }] }).column, "done");
});

test("Done is the first column to go when the board is narrow", () => {
  assert.equal(showDone(1440, false), true);
  assert.equal(showDone(1440, true), false);
  assert.equal(showDone(1760, true), true);
  assert.equal(showDone(1380, false), true);
  assert.equal(showDone(1300, false), false);
  assert.equal(showDone(undefined, false), false);
});

test("doneNote says how long ago a task was closed", () => {
  const ago = (ms) => `${Math.round((Date.parse("2026-12-07T12:00:00Z") - ms) / 3600000)}h`;
  assert.equal(doneNote("2026-12-07T09:00:00Z", ago), "closed 3h ago");
  assert.equal(doneNote(null, ago), "closed");
});

test("relocate follows the selected task across columns and drops it when gone", () => {
  const sel = { ref: "p#1", id: 1, title: "T", column: "merge", role: null };
  const board = { queue: [], working: [], merge: [{ ref: "p#1", title: "T" }], needs: [] };
  assert.equal(relocate(sel, board).column, "merge");
  const moved = relocate(sel, { ...board, merge: [], working: [{ ref: "p#1", title: "T", role: "reviewer" }] });
  assert.deepEqual([moved.column, moved.role], ["working", "reviewer"]);
  assert.equal(relocate(sel, { queue: [], working: [], merge: [], needs: [] }), null);
  const two = { working: [{ ref: "p#1", role: "worker" }, { ref: "p#1", role: "reviewer" }] };
  assert.equal(relocate({ ref: "p#1", column: "working", role: "reviewer" }, two).role, "reviewer");
  assert.equal(relocate(null, board), null);
});

test("buttonClick always stops the click, and acts only when enabled", () => {
  let stops = 0, acts = 0;
  const cx = { stop_propagation: () => { stops++; } };
  buttonClick(false, () => { acts++; })(null, cx);
  buttonClick(true, () => { acts++; })(null, cx);
  assert.deepEqual([stops, acts], [2, 1]);
});

test("boardUrl is the project's route", () => {
  assert.equal(boardUrl("http://localhost:4242", "factory-demo"), "http://localhost:4242/#factory-demo");
});

test("relocate keeps a goal while it is in the goals row", () => {
  const sel = { ref: "p#9", id: 9, column: "goal" };
  assert.equal(relocate(sel, { goals: [{ ref: "p#9", title: "G" }] }).column, "goal");
  assert.equal(relocate(sel, { goals: [] }), null);
});

test("spaceAccent uses the space's color, else the accent; onColor keeps text readable", () => {
  const sp = { id: "s1", name: "Work" };
  assert.equal(spaceAccent({ s1: "ansi4" }, sp, {}, "#e3814f"), "#5b8def");
  assert.equal(spaceAccent({ s1: "#123456" }, sp, {}, "#e3814f"), "#123456");
  assert.equal(spaceAccent({}, sp, {}, "#e3814f"), "#e3814f");
  assert.equal(spaceAccent({ s1: "ansi4" }, { id: "s1", name: "~" }, {}, "#e3814f"), "#e3814f");
  assert.equal(spaceAccent({ s1: "ansi4" }, undefined, {}, "#e3814f"), "#e3814f");
  assert.equal(onColor("#5b8def"), "#ffffff");
  assert.equal(onColor("#f5d76e"), "#1d1d1f");
});

test("mergeBlocked: a failed merge can be tried again after a while; send-back failures never block it", () => {
  const fail = { error: "Committer identity unknown", at: 1000 };
  assert.equal(mergeBlocked(fail, 1000 + MERGE_RETRY_MS - 1), true);
  assert.equal(mergeBlocked(fail, 1000 + MERGE_RETRY_MS), false);
  assert.equal(mergeBlocked({ ...fail, sendback: true }, 1000), false);
  assert.equal(mergeBlocked(undefined, 1000), false);
});

test("noticeOf shows the note of a successful merge only", () => {
  assert.equal(noticeOf({ ok: true, note: "merged, but cleanup failed: x" }), "merged, but cleanup failed: x");
  assert.equal(noticeOf({ ok: true }), null);
  assert.equal(noticeOf({ ok: false, error: "e", note: "n" }), null);
});

test("a lead's second line names its goal and progress; chips cut long goal titles", () => {
  assert.equal(leadNote({ title: "Sin Funcation", done: 1, total: 3 }, "x"), "Sin Funcation · 1/3 · listening");
  assert.equal(leadNote(undefined, "Goal"), "Goal · listening");
  assert.equal(chipText("Add a divide function"), "Add a divide fu…");
  assert.equal(chipText("Short"), "Short");
});

test("doneWidth: a fifth of the board while Done fits, 0 once it folds", () => {
  assert.equal(doneWidth(1440, false), Math.floor((1440 - 64 - 64) / 5));
  assert.equal(doneWidth(1440, true), 0);
  assert.equal(doneWidth(1900, true), Math.floor((1900 - 64 - 380 - 64) / 5));
  assert.equal(doneWidth(undefined, false), 0);
});

test("switchState turns on only when the engine reports ready, and off always", () => {
  assert.deepEqual(switchState(true, { ready: { ok: false, why: "Pick a space" } }), { enabled: true, tip: "Turn the factory off" });
  assert.deepEqual(switchState(false, { ready: { ok: true, why: null } }), { enabled: true, tip: "Turn the factory on" });
  assert.deepEqual(switchState(false, { ready: { ok: false, why: "claude is not installed" } }), { enabled: false, tip: "claude is not installed" });
  assert.equal(switchState(false, { ready: null }).enabled, false);
  assert.equal(switchState(false, undefined).enabled, false);
});

test("switchClick asks before turning off only while agents work", () => {
  const ready = { ready: { ok: true, why: null } };
  assert.equal(switchClick(true, ready, 0), "off");
  assert.equal(switchClick(true, ready, 2), "ask");
  assert.equal(switchClick(false, ready, 0), "on");
  assert.equal(switchClick(false, { ready: { ok: false, why: "Pick a space" } }, 0), "none");
  assert.equal(switchClick(false, undefined, 3), "none");
});

test("offDetail counts the working agents", () => {
  assert.equal(offDetail(1), "1 agent is working.");
  assert.equal(offDetail(3), "3 agents are working.");
});
