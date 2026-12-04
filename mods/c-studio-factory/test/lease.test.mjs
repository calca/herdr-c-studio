import { test } from "node:test";
import assert from "node:assert/strict";
import { canLead } from "../lease.js";

test("no lease: anyone leads", () => {
  assert.equal(canLead(null, "a", 1000), true);
});
test("a fresh lease of another owner blocks", () => {
  assert.equal(canLead({ owner: "b", at: 1000 }, "a", 5000), false);
});
test("a stale lease is taken over", () => {
  assert.equal(canLead({ owner: "b", at: 1000 }, "a", 7001), true);
});
test("the owner keeps its lease", () => {
  assert.equal(canLead({ owner: "a", at: 0 }, "a", 99999), true);
});
