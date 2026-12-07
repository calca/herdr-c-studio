import { test } from "node:test";
import assert from "node:assert/strict";
import { factoryDot, factoryIconColor, factoryShown } from "../factory-button.js";

test("dot: error wins, then anything waiting for you, else none", () => {
  assert.equal(factoryDot({ error: "boom", toMerge: 2, needs: [{}] }), "error");
  assert.equal(factoryDot({ toMerge: 1, needs: [] }), "attention");
  assert.equal(factoryDot({ toMerge: 0, needs: [{}] }), "attention");
  assert.equal(factoryDot({ toMerge: 0, needs: [], error: null }), "none");
  assert.equal(factoryDot(undefined), "none");
});

test("icon color: space color only while the factory is on", () => {
  assert.equal(factoryIconColor({ on: true }, "#123456"), "#123456");
  assert.equal(factoryIconColor({ on: false }, "#123456"), null);
  assert.equal(factoryIconColor({ on: true }, undefined), null);
  assert.equal(factoryIconColor(undefined, "#123456"), null);
});

test("the button needs a factory project, unless the factory is on or has an error", () => {
  assert.equal(factoryShown({ space: "s1", spaces: {} }, undefined), false);
  assert.equal(factoryShown({ space: "s1", spaces: { s1: { project: null } } }, {}), false);
  assert.equal(factoryShown({ space: "s1", spaces: { s1: { project: "demo" } } }, {}), true);
  assert.equal(factoryShown(undefined, { error: "boom" }), true);
});
