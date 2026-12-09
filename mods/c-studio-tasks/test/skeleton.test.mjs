import { test } from "node:test";
import assert from "node:assert/strict";
import { cachePut, cacheGet, sections, revealed } from "../skeleton.js";

test("cachePut: newest last, a re-put moves to the end, at most max, statuses kept", () => {
  let c = { statuses: ["todo"] };
  for (const id of [1, 2, 3]) c = cachePut(c, `p#${id}`, { id }, 3);
  c = cachePut(c, "p#1", { id: 1, v: 2 }, 3);
  c = cachePut(c, "p#4", { id: 4 }, 3);
  assert.deepEqual(Object.keys(c.items), ["p#3", "p#1", "p#4"]);
  assert.deepEqual(cacheGet(c, "p#1"), { id: 1, v: 2 });
  assert.equal(cacheGet(c, "p#2"), null);
  assert.equal(cacheGet(null, "p#1"), null);
  assert.deepEqual(c.statuses, ["todo"]);
});

test("sections: head needs a title, controls a status and the board's statuses, body the detail", () => {
  assert.deepEqual(sections({ id: 4, project: "p" }, [], null), { head: false, controls: false, body: false });
  assert.deepEqual(sections({ id: 4, title: "x", status: "todo" }, [], null), { head: true, controls: false, body: false });
  assert.deepEqual(sections({ id: 4, title: "x", status: "todo" }, ["todo"], { id: 4 }), { head: true, controls: true, body: true });
  assert.deepEqual(sections(null, null, null), { head: false, controls: false, body: false });
});

test("revealed: only parts that were a skeleton and are now real", () => {
  const none = { head: false, controls: false, body: false };
  assert.deepEqual(revealed(none, { head: true, controls: true, body: false }), ["head", "controls"]);
  assert.deepEqual(revealed({ head: true, controls: true, body: false }, { head: true, controls: true, body: true }), ["body"]);
  // Cached: everything known from the start, nothing to fade.
  assert.deepEqual(revealed({ head: true, controls: true, body: true }, { head: true, controls: true, body: true }), []);
  assert.deepEqual(revealed(undefined, { head: true }), []);
});
