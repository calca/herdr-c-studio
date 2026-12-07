import { test } from "node:test";
import assert from "node:assert/strict";
import { factoryDot, factoryIconColor, factoryShown, mixTint } from "../ctas.js";

test("dot: error wins, then anything waiting for you, else none", () => {
  assert.equal(factoryDot({ error: "boom", toMerge: 2 }), "error");
  assert.equal(factoryDot({ toMerge: 1, needs: [] }), "attention");
  assert.equal(factoryDot({ toMerge: 0, needs: [{}] }), "attention");
  assert.equal(factoryDot({ toMerge: 0, needs: [] }), "none");
  assert.equal(factoryDot(undefined), "none");
});

test("icon color only while the factory is on", () => {
  assert.equal(factoryIconColor({ on: true }, "#5b8def"), "#5b8def");
  assert.equal(factoryIconColor({ on: false }, "#5b8def"), null);
  assert.equal(factoryIconColor({ on: true }, null), null);
});

test("button shows once a project is set, or while on / in error", () => {
  assert.equal(factoryShown({ space: "s", spaces: { s: { project: "p" } } }, null), true);
  assert.equal(factoryShown({}, { on: true }), true);
  assert.equal(factoryShown({}, { error: "x" }), true);
  assert.equal(factoryShown({}, null), false);
});

test("mixTint blends 30% of the color and keeps the alpha", () => {
  assert.equal(mixTint("#000000a6", "#ffffff"), "#4d4d4da6");
  assert.equal(mixTint("#112233ff", null), "#112233ff");
});
