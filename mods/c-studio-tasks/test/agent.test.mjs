import { test } from "node:test";
import assert from "node:assert/strict";
import { sessionArgs, sameTerminal } from "../agent-args.js";

const KNOWN = [
  { key: "claude", name: "Claude Code", run: ["claude"], installed: true },
  { key: "copilot", name: "Copilot", run: ["copilot"], installed: true },
];

test("an agent beside starts the same agent in the same space and folder", () => {
  assert.deepEqual(sessionArgs({ space: "sp1", cwd: "/r", program: "copilot" }, KNOWN),
    { space: "sp1", folder: "/r", name: "Copilot", argv: ["copilot"], agent: true });
});

test("the agent is matched by name too, case-insensitive", () => {
  assert.deepEqual(sessionArgs({ space: "sp1", cwd: "/r", program: "claude code" }, KNOWN).argv, ["claude"]);
});

test("a shell beside opens a shell", () => {
  assert.deepEqual(sessionArgs({ space: "sp1", cwd: "/r", program: "shell" }, KNOWN),
    { space: "sp1", folder: "/r", agent: false });
});

test("nothing beside opens a shell in the current space", () => {
  assert.deepEqual(sessionArgs(null, KNOWN), { agent: false });
});

test("an agent address matches its terminal, here or on another machine", () => {
  assert.equal(sameTerminal("t6n", "t6n"), true);
  assert.equal(sameTerminal("mini/t6n", "t6n"), true);
  assert.equal(sameTerminal("t16n", "t6n"), false);
  assert.equal(sameTerminal("at6n", "t6n"), false);
  assert.equal(sameTerminal(undefined, "t6n"), false);
});
