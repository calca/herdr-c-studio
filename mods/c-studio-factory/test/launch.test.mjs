import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { branchFor, worktreePath, defaultBranch, ensureWorktree, workerPrompt, argvFor, trustClaude } from "../launch.js";

const task = { project: "web", id: 12, ref: "web#12", title: "Fix login" };
const exec = (cmd, args, { cwd } = {}) => new Promise((res) =>
  execFile(cmd, args, { cwd }, (e, stdout, stderr) => res({ code: e ? (typeof e.code === "number" ? e.code : 1) : 0, stdout, stderr })));
const sh = async (cwd, ...args) => { const r = await exec("git", args, { cwd }); assert.equal(r.code, 0, r.stderr); };
async function repo(branch) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "factory-launch-")));
  await sh(dir, "init", "-b", branch);
  await sh(dir, "config", "user.name", "t");
  await sh(dir, "config", "user.email", "t@t");
  await sh(dir, "commit", "--allow-empty", "-m", "init");
  return dir;
}
const rm = (...d) => d.forEach((x) => fs.rmSync(x, { recursive: true, force: true }));

test("branch and folder names", () => {
  assert.equal(branchFor(task), "factory/web-12");
  assert.equal(worktreePath("/w", "/src/app", task), "/w/app/factory-web-12");
});

test("the prompt names the task, folder and branch", () => {
  const p = workerPrompt(task, { branch: "factory/web-12", path: "/w/app/factory-web-12" });
  for (const s of ["web#12", "/w/app/factory-web-12", "factory/web-12", "Never push"]) assert.ok(p.includes(s), s);
});

test("copilot gets allow and deny flags, the model only when set, the prompt last after -i", () => {
  const a = argvFor("copilot", "", "hi");
  assert.deepEqual(a.slice(-2), ["-i", "hi"]);
  assert.ok(a.includes("shell(git push)"));
  assert.ok(!a.includes("--model"));
  const b = argvFor("copilot", "gpt-5", "hi");
  const i = b.indexOf("--model");
  assert.deepEqual(b.slice(i, i + 2), ["--model", "gpt-5"]);
});

test("claude gets acceptEdits and the prompt last", () => {
  const a = argvFor("claude", "sonnet", "hi");
  assert.deepEqual(a.slice(-2), ["--", "hi"]);
  assert.ok(a.includes("acceptEdits"));
  assert.ok(a.includes("Bash(git push:*)"));
});

test("trustClaude marks the folder trusted and keeps the rest", () => {
  const src = { theme: "x", projects: { "/a": { foo: 1 }, "/b": { hasTrustDialogAccepted: false, bar: 2 } } };
  const out = trustClaude(src, "/b");
  assert.equal(out.projects["/b"].hasTrustDialogAccepted, true);
  assert.equal(out.projects["/b"].bar, 2);
  assert.deepEqual(out.projects["/a"], { foo: 1 });
  assert.equal(out.theme, "x");
  assert.equal(src.projects["/b"].hasTrustDialogAccepted, false);
  assert.equal(trustClaude({}, "/c").projects["/c"].hasTrustDialogAccepted, true);
});

test("ensureWorktree makes a branch from the default branch, then reuses it", async () => {
  const r = await repo("main");
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "factory-root-")));
  try {
    const a = await ensureWorktree({ repo: r, root, task, exec });
    assert.equal(a.branch, "factory/web-12");
    assert.ok(fs.existsSync(a.path));
    const b = await ensureWorktree({ repo: r, root, task, exec });
    assert.equal(b.path, a.path);
  } finally { rm(r, root); }
});

test("ensureWorktree rejects outside a git repo", async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "factory-nogit-"));
  try { await assert.rejects(ensureWorktree({ repo: d, root: d, task, exec })); } finally { rm(d); }
});

test("defaultBranch falls back to master", async () => {
  const r = await repo("master");
  try { assert.equal(await defaultBranch(r, exec), "master"); } finally { rm(r); }
});

test("ensureWorktree refuses a branch checked out in the main checkout", async () => {
  const r = await repo("main");
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "factory-root-")));
  try {
    await sh(r, "checkout", "-b", "factory/web-12");
    await assert.rejects(ensureWorktree({ repo: r, root, task, exec }), (e) => e.message === `factory/web-12 is checked out in ${r}`);
  } finally { rm(r, root); }
});

test("ensureWorktree refuses a branch checked out in another worktree", async () => {
  const r = await repo("main");
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "factory-root-")));
  const other = path.join(root, "elsewhere");
  try {
    await sh(r, "worktree", "add", "-b", "factory/web-12", other);
    await assert.rejects(ensureWorktree({ repo: r, root, task, exec }), /factory\/web-12 is checked out in .*elsewhere/);
  } finally { rm(r, root); }
});

test("defaultBranch returns the local branch origin/HEAD points to", async () => {
  const origin = await repo("main");
  const clone = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "factory-clone-")));
  try {
    await sh(clone, "clone", origin, ".");
    assert.equal(await defaultBranch(clone, exec), "main");
    await sh(clone, "checkout", "-b", "work");
    await sh(clone, "branch", "-D", "main");
    assert.equal(await defaultBranch(clone, exec), "origin/main");
  } finally { rm(origin, clone); }
});
