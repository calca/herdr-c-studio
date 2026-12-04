import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePrompt, keysFor } from "../prompt.js";

const CLAUDE = `⏺ Bash(rm -rf build)
  ⎿  Running…

────────────────────────────────────────
 Bash command

   rm -rf build
   Remove the build folder

 Do you want to proceed?
 ❯ 1. Yes
   2. Yes, and don't ask again for rm commands in
      /Users/me/app
   3. No, and tell Claude what to do differently (esc)

`;

const COPILOT = `╭──────────────────────────────────────╮
│ Run shell command                    │
│ Do you want to run this command?     │
│                                      │
│   1. Yes                             │
│ ❯ 2. Yes, and approve rm for the rest of the session │
│   3. No (Esc)                        │
╰──────────────────────────────────────╯`;

test("a Claude permission prompt gives its question, options and selection", () => {
  assert.deepEqual(parsePrompt(CLAUDE), {
    question: "Do you want to proceed?",
    options: ["Yes", "Yes, and don't ask again for rm commands in", "No, and tell Claude what to do differently (esc)"],
    selected: 0,
  });
});

const CLAUDE_ASK = `────────────────────────────────────────
 ☐ Validation

Which validation approach should I use for the login form?

❯ 1. Small regex
     A few hand-written regex checks. No new dependencies.
  2. validator package
     Add the \`validator\` npm package for ready-made checks.
  3. zod
     Add \`zod\` for schema-based validation.
  4. Type something.
────────────────────────────────────────
  5. Chat about this

Enter to select · ↑/↓ to navigate · Esc to cancel
`;

test("a Claude question keeps its options across the rule and drops their descriptions", () => {
  assert.deepEqual(parsePrompt(CLAUDE_ASK), {
    question: "Which validation approach should I use for the login form?",
    options: ["Small regex", "validator package", "zod", "Type something.", "Chat about this"],
    selected: 0,
  });
});

test("box borders are ignored and the marked option is the selection", () => {
  const p = parsePrompt(COPILOT);
  assert.equal(p.question, "Do you want to run this command?");
  assert.equal(p.options.length, 3);
  assert.equal(p.options[2], "No (Esc)");
  assert.equal(p.selected, 1);
});

test("only the last menu on screen counts", () => {
  const old = "Pick one\n ❯ 1. Old\n   2. Older\n\nsome output\n";
  assert.equal(parsePrompt(old + CLAUDE).options[0], "Yes");
});

test("a numbered list in the output is not a menu without a selection marker", () => {
  assert.equal(parsePrompt("Steps:\n1. Build\n2. Test\n\n> "), null);
});

test("a menu with text after it is no longer the prompt", () => {
  assert.equal(parsePrompt(CLAUDE + "\n⏺ Removed build.\n\n> \n"), null);
});

test("no menu, no prompt", () => {
  assert.equal(parsePrompt(""), null);
});

test("choosing an option moves from the selection, then presses enter", () => {
  assert.deepEqual(keysFor({ selected: 0 }, 0), ["enter"]);
  assert.deepEqual(keysFor({ selected: 0 }, 2), ["down", "down", "enter"]);
  assert.deepEqual(keysFor({ selected: 1 }, 0), ["up", "enter"]);
});
