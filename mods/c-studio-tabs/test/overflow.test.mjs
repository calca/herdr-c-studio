import { test } from "node:test";
import assert from "node:assert/strict";
import { overflow } from "../overflow.js";

const mk = (n, active, blocked = []) => Array.from({ length: n }, (_, i) => ({ id: i, active: i === active, status: blocked.includes(i) ? "blocked" : "idle" }));
const ids = (list) => list.map((t) => t.id);

test("everything fits: nothing hidden", () => {
  const r = overflow(mk(3, 1), 4);
  assert.deepEqual(ids(r.shown), [0, 1, 2]);
  assert.deepEqual([r.left.length, r.right.length], [0, 0]);
});

test("window follows the active tab, contiguous", () => {
  assert.deepEqual(ids(overflow(mk(8, 1), 4).shown), [0, 1, 2, 3]);
  const r = overflow(mk(8, 6), 4);
  assert.deepEqual(ids(r.shown), [3, 4, 5, 6]);
  assert.deepEqual(ids(r.left), [0, 1, 2]);
  assert.deepEqual(ids(r.right), [7]);
});

test("start shifts the window and is clamped", () => {
  assert.deepEqual(ids(overflow(mk(8, 0), 4, 2).shown), [2, 3, 4, 5]);
  assert.deepEqual(ids(overflow(mk(8, 0), 4, 99).shown), [4, 5, 6, 7]);
  assert.equal(overflow(mk(8, 7), 4, -5).start, 0);
  assert.equal(overflow(mk(3, 0), 4, 2).start, 0);
});

test("blocked flags only look at hidden tabs per side", () => {
  const r = overflow(mk(8, 3, [0, 7]), 4);
  assert.deepEqual(ids(r.shown), [0, 1, 2, 3]);
  assert.equal(r.blockedLeft, false);
  assert.equal(r.blockedRight, true);
  const l = overflow(mk(8, 7, [1]), 4);
  assert.equal(l.blockedLeft, true);
  assert.equal(l.blockedRight, false);
});

test("a blocked tab inside the window is not flagged; max 1 shows just the active", () => {
  assert.equal(overflow(mk(8, 0, [2]), 4).blockedRight, false);
  assert.deepEqual(ids(overflow(mk(5, 3), 1).shown), [3]);
});
