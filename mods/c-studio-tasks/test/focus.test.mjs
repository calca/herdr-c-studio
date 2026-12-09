import { test } from "node:test";
import assert from "node:assert/strict";
import { focusNews, factorySession, manualActions, FOCUS_MAX_AGE } from "../focus.js";

test("focusNews takes a request once, and only while it is fresh", () => {
  const f = { project: "factory-demo", id: 47, at: 1000 };
  assert.deepEqual(focusNews(f, 0, 1500), { project: "factory-demo", id: 47, at: 1000 });
  assert.equal(focusNews(f, 1000, 1500), null);
  assert.equal(focusNews(f, 0, 1000 + FOCUS_MAX_AGE + 1), null);
  assert.equal(focusNews(null, 0, 1500), null);
  assert.equal(focusNews({ id: 47, at: 1000 }, 0, 1500), null);
  assert.equal(focusNews({ project: "p", at: 1000 }, 0, 1500), null);
});

test("factorySession prefers the task's worker, else its live lead", () => {
  const live = new Set(["t1", "t2", "t3"]);
  const sessions = [
    { ref: "p#46", role: "lead", terminal: "t1", goal: 46 },
    { ref: "p#47", role: "worker", terminal: "t2" },
    { ref: "p#48", role: "worker", terminal: "gone" },
  ];
  assert.equal(factorySession(sessions, live, "p", 47).terminal, "t2");
  assert.equal(factorySession(sessions, live, "p", 46).role, "lead");
  assert.equal(factorySession(sessions, live, "p", 48), null);
  assert.equal(factorySession(sessions, live, "q", 47), null);
  assert.equal(factorySession(undefined, live, "p", 47), null);
});

test("manualActions: Chat / New session only for tasks the factory doesn't run", () => {
  const ses = { ref: "p#47", role: "worker", terminal: "t2" };
  assert.equal(manualActions(null, null), true);
  assert.equal(manualActions(null, ses), false);
  assert.equal(manualActions("mc", null), false);
  assert.equal(manualActions("mc", ses), false);
});
