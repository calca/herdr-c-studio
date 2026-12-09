import { test } from "node:test";
import assert from "node:assert/strict";
import { childState, goalProgress, reviewAccent } from "../goal.js";

test("childState follows the Factory board's columns", () => {
  const m = (t) => childState(t).mark;
  assert.equal(m({ status: "review", escalated: true, tags: ["g1", "ask"] }), "blocked");
  assert.equal(m({ status: "review", escalated: true, tags: ["g1", "merge"] }), "review");
  assert.equal(m({ status: "doing", tags: [] }), "working");
  assert.equal(m({ status: "done", escalated: true, tags: [] }), "done");
  assert.deepEqual(childState({ status: "todo", tags: [], waiting: [47] }), { mark: "queue", word: "after #47" });
  assert.equal(childState({ status: "todo", tags: [] }).word, "queued");
});

test("goalProgress counts done tasks", () => {
  assert.equal(goalProgress([{ status: "done" }, { status: "todo" }]), "1/2 done");
  assert.equal(goalProgress([]), null);
});

test("reviewAccent uses the factory space's color only for the factory project", () => {
  const f = { space: "s1", spaces: { s1: { project: "factory-demo" } } }, sp = [{ id: "s1", name: "Work" }], th = { accent: "#0000ff" };
  assert.equal(reviewAccent(f, sp, { s1: "ansi6" }, "factory-demo", th), "#22a99a");
  assert.equal(reviewAccent(f, sp, { s1: "ansi6" }, "other", th), "#0000ff");
  assert.equal(reviewAccent(f, sp, {}, "factory-demo", th), "#0000ff");
  assert.equal(reviewAccent(null, sp, { s1: "ansi6" }, "factory-demo", th), "#0000ff");
});
