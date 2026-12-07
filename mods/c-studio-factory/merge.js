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
  const text = String(m.stderr || m.stdout || "merge failed").trim();
  const inProgress = (await git(exec, repo, ["rev-parse", "-q", "--verify", "MERGE_HEAD"])).code === 0;
  const conflicted = String((await git(exec, repo, ["diff", "--name-only", "--diff-filter=U"])).stdout ?? "").trim() !== "";
  if (!inProgress && !conflicted) return { result: "error", error: text.split("\n")[0] };
  const abort = await git(exec, repo, ["merge", "--abort"]);
  const left = (await git(exec, repo, ["rev-parse", "-q", "--verify", "MERGE_HEAD"])).code === 0;
  const dirty = (await git(exec, repo, ["status", "--porcelain"])).stdout;
  if (abort.code !== 0 || left || String(dirty ?? "").trim()) return { result: "error", error: `main checkout left mid-merge: ${repo}` };
  return conflicted ? { result: "conflict", error: text } : { result: "error", error: text.split("\n")[0] };
}

export async function cleanupBranch({ repo, path, branch, exec }) {
  const w = await git(exec, repo, ["worktree", "remove", path]);
  const b = await git(exec, repo, ["branch", "-d", branch]);
  const bad = [w, b].find((r) => r.code !== 0);
  return bad ? { ok: false, error: String(bad.stderr || bad.stdout || "cleanup failed").trim() } : { ok: true };
}

export async function diffStat({ repo, base, branch, exec }) {
  const r = await git(exec, repo, ["diff", "--shortstat", `${base}...${branch}`]);
  const out = String(r.stdout ?? "");
  const num = (re) => Number(re.exec(out)?.[1] ?? 0);
  return { added: num(/(\d+) insertion/), removed: num(/(\d+) deletion/), files: num(/(\d+) file/) };
}
