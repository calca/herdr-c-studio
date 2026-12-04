import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeCheck, mergeBranch, cleanupBranch, diffStat } from "../merge.js";

// answers: "<args joined>" -> {code, stdout}; unknown commands succeed with empty output.
function fake(answers = {}) {
  const calls = [];
  const exec = async (cmd, args, opts) => {
    calls.push([cmd, ...args]);
    return { code: 0, stdout: "", stderr: "", ...(answers[args.join(" ")] ?? {}) };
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
  const { exec, calls } = fake({ "merge-base --is-ancestor factory/w-1 main": { code: 1 }, "merge --no-ff --no-edit factory/w-1": { code: 1, stdout: "CONFLICT" } });
  const r = await mergeBranch({ repo, base: "main", branch: "factory/w-1", exec });
  assert.equal(r.result, "conflict");
  assert.ok(calls.some((c) => c.join(" ") === "git merge --abort"));
});

test("already merged branch completes without merging", async () => {
  const { exec, calls } = fake();
  assert.deepEqual(await mergeBranch({ repo, base: "main", branch: "factory/w-1", exec }), { result: "already" });
  assert.ok(!calls.some((c) => c[1] === "merge"));
});

test("cleanup removes the worktree then the branch", async () => {
  const { exec, calls } = fake();
  await cleanupBranch({ repo, path: "/w/x", branch: "factory/w-1", exec });
  assert.deepEqual(calls.map((c) => c.slice(1).join(" ")), ["worktree remove --force /w/x", "branch -D factory/w-1"]);
});

test("diffStat parses shortstat", async () => {
  const { exec, calls } = fake({ "diff --shortstat main...factory/w-1": { stdout: " 3 files changed, 10 insertions(+), 2 deletions(-)\n" } });
  assert.deepEqual(await diffStat({ repo, base: "main", branch: "factory/w-1", exec }), { added: 10, removed: 2, files: 3 });
  const one = fake({ "diff --shortstat main...b": { stdout: " 1 file changed, 4 insertions(+)\n" } });
  assert.deepEqual(await diffStat({ repo, base: "main", branch: "b", exec: one.exec }), { added: 4, removed: 0, files: 1 });
  const none = fake();
  assert.deepEqual(await diffStat({ repo, base: "main", branch: "b", exec: none.exec }), { added: 0, removed: 0, files: 0 });
});
