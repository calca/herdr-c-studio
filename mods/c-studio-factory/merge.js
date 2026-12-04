// Git steps of the merge gate. `exec(cmd, args, {cwd})` is injected; only the engine calls these.

const git = (exec, repo, args) => exec("git", args, { cwd: repo });

export async function mergeCheck({ repo, base, exec }) {
  const st = await git(exec, repo, ["status", "--porcelain"]);
  if (st.code !== 0) return { ok: false, why: "could not read the main checkout" };
  if (String(st.stdout).trim()) return { ok: false, why: "main checkout has uncommitted changes" };
  const head = await git(exec, repo, ["symbolic-ref", "--short", "HEAD"]);
  const cur = String(head.stdout ?? "").trim();
  if (head.code !== 0 || cur !== base) return { ok: false, why: `main checkout is on ${cur || "no branch"}, not ${base}` };
  return { ok: true };
}

export async function mergeBranch({ repo, base, branch, exec }) {
  if ((await git(exec, repo, ["merge-base", "--is-ancestor", branch, base])).code === 0) return { result: "already" };
  const m = await git(exec, repo, ["merge", "--no-ff", "--no-edit", branch]);
  if (m.code === 0) return { result: "merged" };
  await git(exec, repo, ["merge", "--abort"]);
  return { result: "conflict", error: String(m.stderr || m.stdout || "merge failed").trim() };
}

export async function cleanupBranch({ repo, path, branch, exec }) {
  const w = await git(exec, repo, ["worktree", "remove", "--force", path]);
  const b = await git(exec, repo, ["branch", "-D", branch]);
  const bad = [w, b].find((r) => r.code !== 0);
  return bad ? { ok: false, error: String(bad.stderr || bad.stdout || "cleanup failed").trim() } : { ok: true };
}

export async function diffStat({ repo, base, branch, exec }) {
  const r = await git(exec, repo, ["diff", "--shortstat", `${base}...${branch}`]);
  const out = String(r.stdout ?? "");
  const num = (re) => Number(re.exec(out)?.[1] ?? 0);
  return { added: num(/(\d+) insertion/), removed: num(/(\d+) deletion/), files: num(/(\d+) file/) };
}
