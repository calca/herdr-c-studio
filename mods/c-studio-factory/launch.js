// Worktrees, launch argv and the worker prompt for factory agents.

const base = (p) => p.replace(/\/+$/, "").split("/").pop();
const slug = (task) => `${task.project}-${task.id}`;

export const branchFor = (task) => `factory/${slug(task)}`;
export const worktreePath = (root, repo, task) => `${root.replace(/\/+$/, "")}/${base(repo)}/factory-${slug(task)}`;

const goalSlug = (task) => `${task.project}-goal-${task.id}`;
export const leadBranchFor = (task) => `factory/${goalSlug(task)}`;
export const leadWorktreePath = (root, repo, task) => `${root.replace(/\/+$/, "")}/${base(repo)}/factory-${goalSlug(task)}`;

const git = (exec, cwd, args) => exec("git", args, { cwd });

export async function defaultBranch(repo, exec) {
  const has = async (ref) => (await git(exec, repo, ["rev-parse", "--verify", "--quiet", ref])).code === 0;
  const head = await git(exec, repo, ["symbolic-ref", "refs/remotes/origin/HEAD"]);
  const name = head.code === 0 ? head.stdout.trim().replace(/^refs\/remotes\/origin\//, "") : "";
  if (name) {
    if (await has(`refs/heads/${name}`)) return name;
    if (await has(`refs/remotes/origin/${name}`)) return `origin/${name}`;
  }
  return (await has("refs/heads/main")) ? "main" : "master";
}

// The directory as the file system sees it (/private/var for /var); the input when it can't be resolved.
async function real(exec, dir) {
  const r = await exec("/bin/sh", ["-c", 'cd "$1" && pwd -P', "sh", dir]);
  return r.code === 0 && r.stdout.trim() ? r.stdout.trim() : dir;
}

export async function ensureWorktree({ repo, root, task, exec, branch, path }) {
  branch = branch ?? branchFor(task);
  path = path ?? worktreePath(root, repo, task);
  const list = await git(exec, repo, ["worktree", "list", "--porcelain"]);
  if (list.code !== 0) throw new Error((list.stderr || list.stdout || "git worktree list failed").trim());
  const wanted = await real(exec, path);
  const blocks = list.stdout.split(/\n\n+/).filter(Boolean).map((block) => {
    const lines = block.split("\n");
    return { at: lines.find((l) => l.startsWith("worktree "))?.slice(9), branch: lines.includes(`branch refs/heads/${branch}`) };
  });
  // The first block is the main checkout: never hand it to an agent.
  for (const [i, b] of blocks.entries()) {
    if (i > 0 && b.at && (await real(exec, b.at)) === wanted) return { path: b.at, branch };
  }
  const elsewhere = blocks.find((b) => b.branch);
  if (elsewhere) throw new Error(`${branch} is checked out in ${elsewhere.at}`);
  const exists = (await git(exec, repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`])).code === 0;
  const args = exists ? ["worktree", "add", path, branch] : ["worktree", "add", "--no-track", "-b", branch, path, await defaultBranch(repo, exec)];
  const r = await git(exec, repo, args);
  if (r.code !== 0) throw new Error((r.stderr || r.stdout || "git worktree add failed").trim());
  return { path, branch };
}

// update_task replaces every tag; an agent that passes only the new one drops goal/g<id> (seen live).
const KEEP_TAGS = "update_task replaces all tags: always pass the task's current tags too (like goal or g<id>), plus or minus the one you change.";

export function workerPrompt(task, { branch, path }) {
  const goalTag = (task.tags ?? []).find((t) => /^g\d+$/.test(t));
  return [
    `You are a factory worker on Kanzo task ${task.ref}: ${task.title}.`,
    "Read it first with the Kanzo get_task tool, including its comments (a review or a merge conflict may be waiting for you there).",
    `Work only in this folder (${path}) on branch ${branch}. Commit your work on this branch. Never push, merge, rebase onto or switch to the main branch.`,
    "Run the project's tests before you finish.",
    "When done, move the task to review with a handoff comment: Completed, Remaining, Verified, Next step.",
    `If you find more work, create a new task in project ${task.project} with create_task (use waits_on if it blocks this one${goalTag ? `, and tag it ${goalTag} too` : ""}) and keep going on yours.`,
    "If you are stuck or need a decision from a human, move the task to review with tag ask and a comment whose first line is your question.",
    KEEP_TAGS,
  ].join("\n");
}

export function reviewerPrompt(task, { branch, path }, base) {
  return [
    `You are a factory reviewer on Kanzo task ${task.ref}: ${task.title}.`,
    "Read it first with the Kanzo get_task tool.",
    `Work only in this folder (${path}) on branch ${branch}. You never edit code and never merge.`,
    `Look at the changes with: git diff ${base}...HEAD`,
    "Run the project's tests.",
    "If it looks good, call update_task to move it to review with escalated true and tags merge (keep any g<id> tag), with a short summary comment.",
    "If it needs changes, call update_task to move it to todo with a comment that starts with: Review: changes requested",
  ].join("\n");
}

export function leadPrompt(goal, { branch, path }, { resume } = {}) {
  const lines = [
    `You are the factory lead for goal ${goal.ref}: ${goal.title}.`,
    "Read it first with the Kanzo get_task tool, and look at the repo.",
    `Work only in this folder (${path}) on branch ${branch}. You never edit code and never merge.`,
    `Plan the goal as tasks in project ${goal.project}, tagged g${goal.id}, with priorities and waits_on, at most 15 tasks total.`,
    "Keep one comment titled Plan on the goal up to date with your plan and progress.",
    "When woken about a task that asks a question: if it is technical, answer it in a comment, remove the ask tag and move the task to todo; otherwise escalate it (set escalated true and tag it lead) for a human to decide.",
    "When told all tasks merged, write a summary comment and move the goal to review with escalated true and tags goal,finished.",
    KEEP_TAGS,
  ];
  if (resume) lines.splice(1, 0, "You are resuming: read the Plan comment first.");
  return lines.join("\n");
}

const DENIED = ["git push", "git merge", "git rebase", "git checkout", "git switch", "git worktree", "git branch -D", "rm -rf"];

export function argvFor(program, role, model, prompt) {
  const m = model ? ["--model", model] : [];
  if (program === "copilot") {
    const allow = role === "worker" ? ["--allow-tool", "shell", "--allow-tool", "write", "--allow-tool", "kanzo"] : ["--allow-tool", "shell", "--allow-tool", "kanzo"];
    return ["copilot", ...allow,
      ...DENIED.flatMap((d) => ["--deny-tool", `shell(${d})`]), ...m, "-i", prompt];
  }
  if (program === "claude") {
    const mode = role === "worker" ? "acceptEdits" : "default";
    return ["claude", "--permission-mode", mode, "--allowedTools", "Bash", "mcp__kanzo",
      "--disallowedTools", ...DENIED.map((d) => `Bash(${d}:*)`), ...m, "--", prompt]; // "--" stops the variadic tool lists swallowing the prompt
  }
  throw new Error(`Unknown program: ${program}`);
}

export function trustClaude(json, path) {
  const projects = json.projects ?? {};
  return { ...json, projects: { ...projects, [path]: { ...projects[path], hasTrustDialogAccepted: true } } };
}
