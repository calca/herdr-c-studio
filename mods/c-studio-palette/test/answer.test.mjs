import { test } from "node:test";
import assert from "node:assert/strict";
import { lastAnswer } from "../answer.js";

// Copilot CLI: the answer follows the last tool (●) or thought (❯) line; a footer and the input box close the screen.
const footer = [
  "",
  " gianluigi:~/repo   Plan: 10% · YOLO",
  "╻▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄",
  "┃",
  "╹▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀",
  " ← open sidebar · Interactive",
];
const turn = [
  " ▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄",
  "  ❯ fammi un riassunto                 1",
  " ▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀",
  " ❯ Thought for 3s                       ┃",
  "                                        ┃",
  " Guardo i file prima di rispondere.     ┃",
  "                                        ┃",
  " ● Read notes.md                        ┃",
  "   12 lines read                        ┃",
  "                                        ┃",
];
const copilot = [
  ...turn,
  " ❯ Thought for 1s                       ┃",
  "                                        ┃",
  " Il rilascio è pronto: i test passano e ┃",
  " la CI è verde.                         ┃",
  "                                        ┃",
  " • Primo punto, abbastanza lungo da     ┃",
  "   fino a capo.                         ┃",
  " • Secondo punto.                       ┃",
  "                                        ┃",
  ...footer,
].join("\n");

// The box around your message is one column wider than the prose, so a word that would just fit still wrapped.
test("copilot: returns the prose after the last tool or thought line", () => {
  assert.equal(lastAnswer(copilot, "copilot"),
    "Il rilascio è pronto: i test passano e la CI è verde.\n\n• Primo punto, abbastanza lungo da fino a capo.\n• Secondo punto.");
});

test("copilot: a tool's output is not an answer", () => {
  assert.equal(lastAnswer([...turn, ...footer].join("\n"), "copilot"), null);
});

// Claude Code: the answer is the last ⏺ block that isn't a tool call, before the turn's ✻ line.
const claude = [
  "❯ che cosa devo fare",
  "",
  "⏺ Bash(git status)",
  "  ⎿  On branch main",
  "",
  "⏺ Oggi è il 3/12. Ecco cosa ti resta, in",
  "  ordine:",
  "",
  "  1. Stampare il mazzo.",
  "  2. Provare le scatole.",
  "",
  "✻ Worked for 5s · done 9:33 AM",
  "",
  "⏺ Remote Control disconnected",
  "────────────────────────────────────────",
  "❯ ",
].join("\n");

test("claude-code: returns the last prose block of the turn, without the marker", () => {
  assert.equal(lastAnswer(claude, "claude-code"),
    "Oggi è il 3/12. Ecco cosa ti resta, in ordine:\n\n1. Stampare il mazzo.\n2. Provare le scatole.");
});

test("claude-code: skips tool calls", () => {
  assert.equal(lastAnswer(claude.split("\n").slice(0, 5).join("\n"), "claude-code"), null);
});

test("other programs have no known answer format", () => {
  assert.equal(lastAnswer(copilot, "zsh"), null);
});
