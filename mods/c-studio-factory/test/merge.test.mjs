import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeCheck, mergeBranch, cleanupBranch, diffStat } from "../merge.js";

// answers: "<args joined>" -> {code, stdout}; unknown commands succeed with empty output.
function fake(answers = {}) {
  const calls = [];
  const exec = async (cmd, args, opts) => {
    calls.push([cmd, ...args]);
    const a = answers[args.join(" ")];
    return { code: 0, stdout: "", stderr: "", ...(Array.isArray(a) ? a.shift() ?? {} : a ?? {}) };
  };
  return { exec, calls };
}
const repo = "/r";

test("dirty main blocks merge", async () => {
  const { exec } = fake({ "status --porcelain": { stdout: " M a.txt\n" } });
  assert.deepEqual(await mergeCheck({ repo, base: "main", exec }), { ok: false, why: "main checkout has uncommitted changes" });
});

test("wrong branch blocks merge", async () => {
  const { exec } = fake({ "symbolic-ref --short HEAD": { stdout: "dev\n" } });
  assert.deepEqual(await mergeCheck({ repo, base: "main", exec }), { ok: false, why: "main checkout is on dev, not main" });
});

test("clean main on the base passes", async () => {
  const { exec } = fake({ "symbolic-ref --short HEAD": { stdout: "main\n" } });
  assert.deepEqual(await mergeCheck({ repo, base: "main", exec }), { ok: true });
});

test("clean merge", async () => {
  const { exec, calls } = fake({ "merge-base --is-ancestor factory/w-1 main": { code: 1 } });
  assert.deepEqual(await mergeBranch({ repo, base: "main", branch: "factory/w-1", exec }), { result: "merged" });
  assert.ok(calls.some((c) => c.join(" ") === "git merge --no-ff --no-edit factory/w-1"));
});

test("conflict aborts", async () => {
  const { exec, calls } = fake({ "merge-base --is-ancestor factory/w-1 main": { code: 1 }, "merge --no-ff --no-edit factory/w-1": { code: 1, stdout: "CONFLICT" }, "diff --name-only --diff-filter=U": { stdout: "a.txt\n" }, "rev-parse -q --verify MERGE_HEAD": [{}, { code: 1 }] });
  const r = await mergeBranch({ repo, base: "main", branch: "factory/w-1", exec });
  assert.equal(r.result, "conflict");
  assert.ok(calls.some((c) => c.join(" ") === "git merge --abort"));
});

test("a failed abort is an error, not a conflict", async () => {
  const { exec } = fake({ "merge-base --is-ancestor b main": { code: 1 }, "merge --no-ff --no-edit b": { code: 1, stdout: "CONFLICT" }, "diff --name-only --diff-filter=U": { stdout: "a.txt\n" }, "merge --abort": { code: 1 }, "rev-parse -q --verify MERGE_HEAD": [{}, {}] });
  assert.deepEqual(await mergeBranch({ repo, base: "main", branch: "b", exec }), { result: "error", error: "main checkout left mid-merge: /r" });
});

test("a merge stopped by a hook is aborted and reported as an error, not a conflict", async () => {
  const { exec, calls } = fake({ "merge-base --is-ancestor b main": { code: 1 }, "merge --no-ff --no-edit b": { code: 1, stderr: "pre-merge-commit hook failed\nmore" }, "rev-parse -q --verify MERGE_HEAD": [{}, { code: 1 }] });
  assert.deepEqual(await mergeBranch({ repo, base: "main", branch: "b", exec }), { result: "error", error: "pre-merge-commit hook failed" });
  assert.ok(calls.some((c) => c.join(" ") === "git merge --abort"));
});

test("a non-conflict failure is an error with the git message", async () => {
  const { exec, calls } = fake({ "merge-base --is-ancestor b main": { code: 1 }, "merge --no-ff --no-edit b": { code: 1, stderr: "fatal: b - not something we can merge\nmore" }, "rev-parse -q --verify MERGE_HEAD": { code: 1 } });
  assert.deepEqual(await mergeBranch({ repo, base: "main", branch: "b", exec }), { result: "error", error: "fatal: b - not something we can merge" });
  assert.ok(!calls.some((c) => c[2] === "--abort"));
});

test("already merged branch completes without merging", async () => {
  const { exec, calls } = fake();
  assert.deepEqual(await mergeBranch({ repo, base: "main", branch: "factory/w-1", exec }), { result: "already" });
  assert.ok(!calls.some((c) => c[1] === "merge"));
});

test("cleanup removes the worktree then the branch", async () => {
  const { exec, calls } = fake();
  await cleanupBranch({ repo, path: "/w/x", branch: "factory/w-1", exec });
  assert.deepEqual(calls.map((c) => c.slice(1).join(" ")), ["worktree remove /w/x", "branch -d factory/w-1"]);
});

test("diffStat parses shortstat", async () => {
  const { exec, calls } = fake({ "diff --shortstat main...factory/w-1": { stdout: " 3 files changed, 10 insertions(+), 2 deletions(-)\n" } });
  assert.deepEqual(await diffStat({ repo, base: "main", branch: "factory/w-1", exec }), { added: 10, removed: 2, files: 3 });
  const one = fake({ "diff --shortstat main...b": { stdout: " 1 file changed, 4 insertions(+)\n" } });
  assert.deepEqual(await diffStat({ repo, base: "main", branch: "b", exec: one.exec }), { added: 4, removed: 0, files: 1 });
  const none = fake();
  assert.deepEqual(await diffStat({ repo, base: "main", branch: "b", exec: none.exec }), { added: 0, removed: 0, files: 0 });
});
