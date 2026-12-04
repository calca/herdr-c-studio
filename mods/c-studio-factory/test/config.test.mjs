import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULTS, configFor, withConfig, readiness, programsFrom, splitClosed } from "../config.js";

const empty = { on: false, space: null, spaces: {} };

test("a new space gets the defaults", () => {
  assert.deepEqual(configFor(empty, "sp1"), DEFAULTS);
});

test("each space remembers its own program", () => {
  let s = withConfig(empty, "sp1", { program: "copilot" });
  s = withConfig(s, "sp2", { program: "claude" });
  assert.equal(configFor(s, "sp1").program, "copilot");
  assert.equal(configFor(s, "sp2").program, "claude");
  assert.deepEqual(empty, { on: false, space: null, spaces: {} });
});

test("models merge key by key", () => {
  const s = { ...empty, spaces: { sp1: { models: { worker: "gpt-5" } } } };
  assert.equal(configFor(s, "sp1").reviewer, undefined);
  assert.equal(configFor(s, "sp1").models.reviewer, "");
  assert.equal(configFor(s, "sp1").models.worker, "gpt-5");
  const t = withConfig(s, "sp1", { models: { lead: "x" } });
  assert.equal(configFor(t, "sp1").models.worker, "gpt-5");
  assert.equal(configFor(t, "sp1").models.lead, "x");
});

test("readiness names the first thing missing", () => {
  const ids = ["sp1"];
  assert.equal(readiness(empty, ids, ["copilot"]).why, "Pick a space");
  assert.equal(readiness({ ...empty, space: "sp9" }, ids, []).why, "The space is gone");
  let s = { ...empty, space: "sp1" };
  assert.equal(readiness(s, ids, []).why, "Pick a Kanzo project");
  s = withConfig(s, "sp1", { project: "p" });
  assert.equal(readiness(s, ids, ["copilot"]).why, "Pick an agent program");
  s = withConfig(s, "sp1", { program: "claude" });
  assert.equal(readiness(s, ids, ["copilot"]).why, "claude is not installed");
  assert.deepEqual(readiness(s, ids, ["claude"]), { ok: true, why: null });
});

test("only installed copilot and claude are offered", () => {
  const known = [
    { key: "copilot", name: "Copilot", run: "copilot", installed: true },
    { key: "claude", name: "Claude", run: "claude", installed: false },
    { key: "codex", name: "Codex", run: "codex", installed: true },
  ];
  assert.deepEqual(programsFrom(known), [{ key: "copilot", name: "Copilot", run: "copilot" }]);
});

test("splitClosed keeps sessions whose tab failed to close and reports them", () => {
  const sessions = [{ tab: "a" }, { tab: "b" }, {}];
  assert.deepEqual(splitClosed(sessions, [true, false, true]), { kept: [{ tab: "b" }], error: "Couldn't close 1 tab(s)" });
  assert.deepEqual(splitClosed(sessions, [true, true, true]), { kept: [], error: null });
});

import { detectPrograms } from "../config.js";
test("detectPrograms finds installed copilot and claude through the login shell", async () => {
  const exec = async (cmd, args) => ({ code: args[1] === "command -v claude" ? 0 : 1, stdout: "", stderr: "" });
  assert.deepEqual(await detectPrograms(exec), [{ key: "claude", name: "Claude", run: "claude" }]);
  assert.deepEqual(await detectPrograms(async () => { throw new Error("x"); }), []);
});
