import { test } from "node:test";
import assert from "node:assert/strict";
import { filterMode, tabShown } from "../filter.js";

test("mode: only 'active' filters, anything else is 'all'", () => {
  assert.equal(filterMode("active"), "active");
  assert.equal(filterMode("all"), "all");
  assert.equal(filterMode(undefined), "all");
  assert.equal(filterMode("bogus"), "all");
});

test("all: every tab shows, idle or without status", () => {
  assert.equal(tabShown({ status: "idle" }, "all", false), true);
  assert.equal(tabShown({}, undefined, false), true);
});

test("active: needs you, working and ready show; idle and no status hide", () => {
  for (const status of ["blocked", "working", "done"]) assert.equal(tabShown({ status }, "active", false), true);
  assert.equal(tabShown({ status: "idle" }, "active", false), false);
  assert.equal(tabShown({ status: null }, "active", false), false);
  assert.equal(tabShown({}, "active", true), false);
});

test("active: the focused tab of the active space stays, even idle", () => {
  assert.equal(tabShown({ status: "idle", active: true }, "active", true), true);
  assert.equal(tabShown({ active: true }, "active", true), true);
  assert.equal(tabShown({ status: "idle", active: true }, "active", false), false);
});
