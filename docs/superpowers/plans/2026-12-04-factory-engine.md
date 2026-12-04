# Factory Engine (0.3.0) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Start/Stop factory that, for one Herdr space and one Kanzo project, starts up to N agent sessions on ready tasks, each in its own git worktree and branch, and hands stuck work to you.

**Architecture:** A new mod `c-studio-factory`, invisible (a 0 px block) in both C-Studio layouts so it runs whichever layout is shown; a lease in shared state keeps one engine across windows and layout switches. Pure modules decide (`plan.js`: state → actions; `config.js`, `launch.js`, `lease.js`); `main.js` gathers state (Kanzo board + events, `agents()`, the session record), applies the actions with `exec`/`herdr-app do`, and publishes a status the status bar shows. The same mod opened as a dialog is the Factory settings and Start/Stop.

**Tech Stack:** Herdr mods (JavaScript, `herdr`, `gpui-kit`, `gpui-base`), Node's built-in test runner, Kanzo 0.4.3 HTTP API, git worktrees, Copilot CLI and Claude Code CLI flags.

**Spec:** `docs/superpowers/specs/2026-12-04-factory-design.md` (this plan is delivery step 1, "0.3.0 Engine": no reviewer, merge gate or lead yet; tasks reaching review simply wait for you).

## Global Constraints

- Edit live files in `~/.config/herdr-app/`; copy to the repo only with `./sync.sh` (fails if `kit.js` copies differ; new mod is picked up by its `c-studio-*` glob).
- A mod can't import from another mod's folder (`herdr-app check` rejects `../other-mod/...`): copy what you need.
- Validate every mod change with `herdr-app check mods/<mod>` run from `~/.config/herdr-app`, then `herdr-app status` → `"errors": []`.
- Tests: `cd mods/c-studio-factory && node --test test/`. Pure modules take their side effects (`fetch`, `exec`, `now`) as parameters.
- Mods have no `setTimeout`: loops use `cx.spawn` + `cx.sleep`. Another layout starts its mods fresh; timers of a hidden block keep running.
- Shared keys: `c-studio-factory` (config store), `c-studio-factory.sessions` (session record), `c-studio-factory.lease`, `c-studio-factory.status`.
- Cap default **3**; idle/done agent with its task still in doing for **2 min** → escalate; blocked for **10 min** → escalate; lease stale after **6 s**, heartbeat every **2 s**.
- Branch name `factory/<project>-<id>`; worktree folder `<worktrees.directory>/<repo folder name>/factory-<project>-<id>` (`worktrees.directory` from Herdr `settings.json`, default `~/.herdr/worktrees`).
- Default branch: `origin/HEAD` if set, else `main` if it exists, else `master`.
- Programs: only `copilot` and `claude` (launcher keys from `shared("new-menu.agents")[machine ?? ""]`, installed ones). One program per space; never start another.
- Escalate = Kanzo `PATCH /api/tasks/<id>` `{status: "review", escalated: true}` plus a comment from author `factory`.
- UI copy in English; README shortcuts in words-and-symbols style already used there.
- Commits as calca with the trailer `Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>`; push only after the user's OK.

## Review Focus

- **Two windows, or a layout switch mid-run:** only one engine acts; the newcomer takes over within 6 s and does not start a second agent for a task already running – tests in Task 1 (`canLead`) and Task 4 (a task in doing with a live session is not started again).
- **Tasks in doing the factory didn't start** (you, or an agent with `next_task`): never touched, never counted against the cap – test in Task 4.
- **Kanzo down or the board unreadable:** no actions, status says why, the loop retries every 10 s – test in Task 4 (`tasks: null` → `[]`), Task 2 (`ping` false on fetch error).
- **The repo can't make a worktree** (not a git repo, branch checked out elsewhere, dirty path): the task stays in todo, the status shows the error, the task is skipped until the factory is restarted – test in Task 5 (`ensureWorktree` rejects on a non-repo folder) and Task 4 (`skip` list).
- **You move a running task out of doing by hand:** the worker tab closes once its agent is no longer working; it is never killed mid-work – test in Task 4.

---

### Task 1: Invisible host and lease

**Files:**
- Create: `mods/c-studio-factory/mod.json`, `mods/c-studio-factory/main.js`, `mods/c-studio-factory/lease.js`, `mods/c-studio-factory/test/lease.test.mjs`, `mods/c-studio-factory/jsconfig.json` (copy from `c-studio-tasks`), `mods/c-studio-factory/kit.js` (copy of `c-studio-tabs/kit.js`, unchanged)
- Modify: `layouts/c-studio.json` (root `children`, after `status`), `layouts/c-studio-mc.json` (root `children`, after `mc`)

**Interfaces:**
- Produces: `canLead(lease: {owner: string, at: number} | null, me: string, now: number, staleMs = 6000): boolean`; `main.js` default export `StudioFactory extends View` that, without `props().overlay`, renders an empty `div()` and runs the engine loop only while it holds the lease (`owner` = a random id made in `init`).

- [ ] **Step 1: Write the failing tests** in `test/lease.test.mjs`:
  - `"no lease: anyone leads"` → `canLead(null, "a", 1000) === true`
  - `"a fresh lease of another owner blocks"` → `canLead({owner: "b", at: 1000}, "a", 5000) === false`
  - `"a stale lease is taken over"` → `canLead({owner: "b", at: 1000}, "a", 7001) === true`
  - `"the owner keeps its lease"` → `canLead({owner: "a", at: 0}, "a", 99999) === true`
- [ ] **Step 2:** `node --test test/` → FAIL (module not found).
- [ ] **Step 3:** Implement `lease.js`. `mod.json`: `{ "place": "none", "title": "C-Studio Factory" }`. `main.js`: in `init`, `cx.spawn` a loop every 2 s: if `canLead(shared("c-studio-factory.lease"), me, Date.now())` write `{owner: me, at: Date.now()}` and set `this.leading = true`, else `false`. Add the block `{ "id": "factory", "type": "block", "size": {"px": 0}, "content": {"mod": "c-studio-factory"} }` to both layouts.
- [ ] **Step 4:** `node --test test/` → PASS. `herdr-app check mods/c-studio-factory`, status `errors: []`.
- [ ] **Step 5: Verify the host runs in both layouts.** Read `shared.json` → `c-studio-factory.lease.at` advances every ~2 s; open Mission Control (cmd+.), it keeps advancing (owner may change once). If a 0 px block never starts, use `{"px": 1}` with `background` transparent and note it in RECIPE.
- [ ] **Step 6: Commit** `feat(factory): invisible host with a lease`.

### Task 2: Kanzo client

**Files:**
- Create: `mods/c-studio-factory/kanzo.js`, `mods/c-studio-factory/test/kanzo.test.mjs`

**Interfaces:**
- Consumes: `resolveUrl(settings, readConfig)` – copy it from `c-studio-tasks/providers/kanzo.js` unchanged (port from `~/kanzo/config.toml`, default 4242).
- Produces: `createKanzo({ base: string, fetch }): Kanzo` with
  - `ping(): Promise<boolean>` (`/api/ping` answers exactly `kanzo`; any error → `false`)
  - `board(project: string): Promise<Task[]>` from `/api/board`, only that project, where `Task = { id: number, ref: "<project>#<id>", project, title, status, tags: string[], human: boolean, escalated: boolean, priority: number /* missing → 2 */, position: number, waiting: number[] /* Kanzo's waiting_on, missing → [] */ }`
  - `patch(id: number, fields: object): Promise<void>` (`PATCH /api/tasks/<id>`)
  - `comment(id: number, body: string): Promise<void>` (`POST /api/tasks/<id>/comments` with `{ body, author: "factory" }`)
  - `events(since: string, project: string, wait = 25): Promise<{ events: object[], last: string, reset: boolean }>`
  - any non-2xx rejects with `Kanzo <status>: <first 200 chars>`.

- [ ] **Step 1: Write the failing tests** with a fake `fetch` returning canned JSON:
  - `"board keeps one project and normalizes missing fields"` – a board with tasks of projects `a` and `b`, one `a` task lacking `priority`, `escalated`, `waiting_on` → result length 1, `priority === 2`, `escalated === false`, `waiting` deep-equals `[]`, `ref === "a#7"`.
  - `"waiting_on becomes waiting"` → `[3, 4]`.
  - `"ping is false when fetch throws"`.
  - `"patch sends JSON with PATCH"` – fake records method, URL `…/api/tasks/7`, body `{"status":"review","escalated":true}`.
  - `"a 500 rejects with the status"` → rejects matching `/Kanzo 500/`.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** Implement `kanzo.js`.
- [ ] **Step 4:** run → PASS; check passes.
- [ ] **Step 5: Commit** `feat(factory): Kanzo client`.

### Task 3: Config per space and the Factory dialog

**Files:**
- Create: `mods/c-studio-factory/config.js`, `mods/c-studio-factory/test/config.test.mjs`
- Modify: `mods/c-studio-factory/main.js` (dialog view when `props().overlay`)

**Interfaces:**
- Produces:
  - `DEFAULTS = { project: null, program: null, cap: 3, models: { worker: "", reviewer: "", lead: "" } }`
  - store shape (shared `c-studio-factory`): `{ on: boolean, space: string | null, spaces: { [spaceId]: Partial<Config> } }`, empty store `{ on: false, space: null, spaces: {} }`
  - `configFor(store, spaceId): Config` – `DEFAULTS` merged with `store.spaces[spaceId]` (models merged key by key)
  - `withConfig(store, spaceId, patch): store` – new object, only that space changed
  - `readiness(store, spaceIds: string[], programs: string[]): { ok: boolean, why: string | null }` – why ∈ `"Pick a space"`, `"The space is gone"`, `"Pick a Kanzo project"`, `"Pick an agent program"`, `"<program> is not installed"`
  - `programsFrom(known: {key, name, run, installed?}[]): {key, name, run}[]` – installed entries whose `key` is `copilot` or `claude`.
- The dialog (opened with `openOverlay({ mod: "c-studio-factory", kind: "dialog", width: 460, height: 420 })`) shows: space picker (spaces of this machine), Kanzo project picker (`/api/board` projects), program picker (`programsFrom`), cap stepper 1–6, three optional model fields (worker, reviewer, lead – reviewer and lead are saved now, used in 0.3.1/0.3.2), the readiness message, and **Start factory** / **Stop factory** (and **Stop now…**, which asks with the `confirm` mod and then closes every recorded factory session's tab). Switching space shows that space's remembered config.

- [ ] **Step 1: Write the failing tests:**
  - `"a new space gets the defaults"` → `configFor(empty, "sp1")` deep-equals `DEFAULTS`.
  - `"each space remembers its own program"` – `withConfig` sp1 `{program: "copilot"}`, sp2 `{program: "claude"}` → `configFor(s, "sp1").program === "copilot"`, sp2 `"claude"`.
  - `"models merge key by key"` – stored `{models: {worker: "gpt-5"}}` → `reviewer === ""`, `worker === "gpt-5"`.
  - `"readiness names the first thing missing"` – no space → `"Pick a space"`; space not in ids → `"The space is gone"`; no project → `"Pick a Kanzo project"`; program `claude` not in `["copilot"]` → `"claude is not installed"`; all set → `{ ok: true, why: null }`.
  - `"only installed copilot and claude are offered"` – known has copilot, claude (installed false), codex → `[copilot]`.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** Implement `config.js`, then the dialog in `main.js`, following the look of `c-studio-update` (dialog) and `c-studio-tasks` (pickers, buttons). Start sets `on: true` only when `readiness().ok`.
- [ ] **Step 4:** run → PASS; check passes; open the dialog with `herdr-app do overlay.open` or from Task 7's status item later, pick values, reopen: they are remembered per space.
- [ ] **Step 5: Commit** `feat(factory): settings per space and Start/Stop`.

### Task 4: The planner

**Files:**
- Create: `mods/c-studio-factory/plan.js`, `mods/c-studio-factory/test/plan.test.mjs`

**Interfaces:**
- Consumes: `Task` (Task 2).
- Produces: `plan(s: PlanState): Action[]` where
  - `PlanState = { on: boolean, cap: number, tasks: Task[] | null, sessions: Session[], agents: { [terminal: string]: { status: "working"|"blocked"|"done"|"idle", since: number | null } }, skip: string[] /* refs */, now: number }`
  - `Session = { ref: string, id: number, role: "worker", terminal: string, tab: string, worktree: string, branch: string, started: number }`
  - `Action = { kind: "start", task: Task } | { kind: "close", session: Session } | { kind: "escalate", session: Session, reason: "stopped" | "idle" | "blocked" } | { kind: "forget", session: Session }`
- Rules, in this order per session: task gone or not in doing → `close` when its agent is not `working` (else nothing), `forget` if its terminal is gone; task in doing and terminal gone → `escalate stopped`; agent `idle`/`done` for ≥ 120 000 ms (`now - since`) → `escalate idle`; agent `blocked` ≥ 600 000 ms → `escalate blocked`. Then, only if `on` and `tasks` is not null: starts for ready tasks (status `todo`, not `human`, `waiting` empty, no tag `goal`, ref not in `sessions` or `skip`), ordered by `priority` then `position`, while live sessions in doing < `cap`.

- [ ] **Step 1: Write the failing tests** (a `task(id, fields)` helper builds Tasks):
  - `"off: no starts, sessions still looked after"` – on false, a ready task, a session whose task is now `review` and agent `idle` → only `[{close}]`.
  - `"starts ready tasks by priority then position up to the cap"` – cap 2, todo tasks P2 pos 1, P0 pos 5, P1 pos 2 → starts ids in order P0, P1 (2 actions).
  - `"running sessions count against the cap"` – cap 3, 3 sessions in doing → no start.
  - `"human, waiting, goal, skipped and already-running tasks are not taken"` → no start for each.
  - `"tasks in doing the factory didn't start are left alone"` – a doing task without session → no actions, and it doesn't count: cap 1, one such task, one ready task → 1 start.
  - `"no board, no actions"` – `tasks: null` → `[]`.
  - `"a task moved out of doing closes its tab only when the agent stops working"` – agent `working` → `[]`; `idle` → `[close]`.
  - `"a worker that stopped without finishing goes to you"` – idle since now-120000 → `escalate idle`; since now-119999 → `[]`.
  - `"a worker blocked for 10 minutes goes to you"` – blocked since now-600000 → `escalate blocked`.
  - `"a worker whose terminal is gone goes to you"` – no agents entry, task doing → `escalate stopped`.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** Implement `plan.js` (pure, no imports).
- [ ] **Step 4:** run → PASS.
- [ ] **Step 5: Commit** `feat(factory): planner`.

### Task 5: Worktrees, launch command and prompt

**Files:**
- Create: `mods/c-studio-factory/launch.js`, `mods/c-studio-factory/test/launch.test.mjs`

**Interfaces:**
- Produces:
  - `branchFor(task): string` → `factory/<project>-<id>`
  - `worktreePath(root: string, repo: string, task): string` → `<root>/<basename(repo)>/factory-<project>-<id>`
  - `defaultBranch(repo, exec): Promise<string>` – per Global Constraints.
  - `ensureWorktree({ repo, root, task, exec }): Promise<{ path, branch }>` – reuse the folder if `git worktree list --porcelain` already has it; else `git worktree add -b <branch> <path> <default>` if the branch doesn't exist, else `git worktree add <path> <branch>`; rejects with git's stderr.
  - `workerPrompt(task, { branch, path }): string` – exact copy below.
  - `argvFor(program: "copilot" | "claude", model: string, prompt: string): string[]` – exact flags below.
  - `trustClaude(json: object, path: string): object` – returns a copy of `~/.claude.json` with `projects[path].hasTrustDialogAccepted = true` (other keys kept).
- `exec(cmd, args, { cwd })` is injected (Herdr's `exec` in the mod; `child_process.execFile` wrapped in the test).

Worker prompt (exact):

```
You are a factory worker on Kanzo task <ref>: <title>.
Read it first with the Kanzo get_task tool, including its comments (a review or a merge conflict may be waiting for you there).
Work only in this folder (<path>) on branch <branch>. Commit your work on this branch. Never push, merge, rebase onto or switch to the main branch.
Run the project's tests before you finish.
When done, move the task to review with a handoff comment: Completed, Remaining, Verified, Next step.
If you find more work, create a new task in project <project> with create_task (use waits_on if it blocks this one) and keep going on yours.
If you are stuck or need a decision from a human, move the task to review with escalated true and ask your question in the comment.
```

Permission flags (exact; `<model>` args only when `model` is non-empty):

| Program | argv |
|---|---|
| copilot | `copilot --allow-tool shell --allow-tool write --allow-tool kanzo --deny-tool "shell(git push)" --deny-tool "shell(git merge)" --deny-tool "shell(git rebase)" --deny-tool "shell(git checkout)" --deny-tool "shell(git switch)" --deny-tool "shell(git worktree)" --deny-tool "shell(git branch -D)" --deny-tool "shell(rm -rf)" [--model <model>] -i <prompt>` |
| claude | `claude --permission-mode acceptEdits --allowedTools "Bash" "mcp__kanzo" --disallowedTools "Bash(git push:*)" "Bash(git merge:*)" "Bash(git rebase:*)" "Bash(git checkout:*)" "Bash(git switch:*)" "Bash(git worktree:*)" "Bash(git branch -D:*)" "Bash(rm -rf:*)" [--model <model>] <prompt>` |

- [ ] **Step 1: Write the failing tests:**
  - `"branch and folder names"` – task `{project: "web", id: 12}`, root `/w`, repo `/src/app` → `factory/web-12`, `/w/app/factory-web-12`.
  - `"the prompt names the task, folder and branch"` – contains `web#12`, the path, `factory/web-12`, `Never push`.
  - `"copilot gets allow and deny flags, the model only when set, the prompt last after -i"` – last two items `["-i", prompt]`; includes `"shell(git push)"`; no `--model` when `""`; `["--model", "gpt-5"]` when set.
  - `"claude gets acceptEdits and the prompt last"`.
  - `"trustClaude marks the folder trusted and keeps the rest"`.
  - `"ensureWorktree makes a branch from the default branch, then reuses it"` – in a temp `git init -b main` repo with one commit: first call creates `factory/web-12` and the folder; second call returns the same path without error.
  - `"ensureWorktree rejects outside a git repo"`.
  - `"defaultBranch falls back to master"` – temp repo `git init -b master`.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** Implement `launch.js`.
- [ ] **Step 4:** run → PASS.
- [ ] **Step 5:** Check by hand that both CLIs accept the argv: run each with `--help` appended before `-i`/prompt is not possible, so start each once in a scratch tab with prompt `say hi and stop` in a temp git repo and confirm it starts without a flag error and without a trust prompt (Claude after `trustClaude`).
- [ ] **Step 6: Commit** `feat(factory): worktrees and launch`.

### Task 6: Engine loop

**Files:**
- Modify: `mods/c-studio-factory/main.js`

**Interfaces:**
- Consumes: Tasks 1–5.
- Produces: shared `c-studio-factory.sessions: Session[]`; shared `c-studio-factory.status: { on: boolean, running: number, cap: number, review: number /* tasks in review, escalated or not */, error: string | null }`.

- [ ] **Step 1:** While leading, run two `cx.spawn` loops:
  - **events:** `kanzo.events(last, project, 25)`; on `reset` drop the cursor; on error `cx.sleep(10000)`; after each reply call `step()`.
  - **tick:** `step()` every 5 s (agent status changes aren't Kanzo events).
- [ ] **Step 2:** `step()`: read config (`configFor(store, store.space)`), `readiness` (not ok → status error = why, factory treated as off), board (error → `tasks: null`, status error `Kanzo not reachable`), `agents()` mapped by terminal (strip `machine/` like `sameTerminal`), then apply `plan(...)` actions one at a time, guarded by a `busy` flag so steps never overlap:
  - **start:** repo = space `folder`; `ensureWorktree`; on error add ref to `skip`, status error `<ref>: <git error>`, continue. For claude, write `trustClaude` into `~/.claude.json` (read/modify/write with `readTextFile`/`writeTextFile`). `PATCH {status: "doing"}`; `herdr-app do tab.new {space, folder: path, name: "<ref> · worker", argv: argvFor(...), focus: false}`; record the session (`tab` from the reply, or found in `spaces()` by terminal).
  - **close:** `herdr-app do tab.close {id: tab, confirmed: true}`; remove the session.
  - **escalate:** `PATCH {status: "review", escalated: true}`; comment by reason – `stopped`: `The factory's agent stopped without finishing. Its work is on branch <branch> in <worktree>.`; `idle`: `The factory's agent went quiet for 2 minutes without moving the task. Its work is on branch <branch> in <worktree>.`; `blocked`: `The factory's agent has been waiting for an answer for 10 minutes: look at tab <ref> · worker.`; remove the session (the tab stays).
  - **forget:** remove the session.
  - Publish `status`.
- [ ] **Step 3:** `herdr-app check mods/c-studio-factory`, status `errors: []`, all tests pass.
- [ ] **Step 4: End-to-end check** in a scratch repo `~/Developer/factory-demo` (git init, one commit, a Herdr space on it) and a scratch Kanzo project `factory-demo` with three todo tasks (one P0, one waiting on another, one human), cap 2, program per your Copilot setup:
  - Start → two tabs `factory-demo#… · worker` open in that space, each in its own worktree on `factory/factory-demo-<id>`, tasks in doing; the human task and the waiting one aren't taken.
  - A worker finishing moves its task to review; its tab closes; the waiting task starts once its blocker is done.
  - Stop → no new tabs; the running one finishes.
  - Switch to Mission Control and back while running → no duplicate tabs.
  - Close a worker tab by hand → its task goes to review, escalated, with the "stopped" comment.
- [ ] **Step 5: Commit** `feat(factory): engine`.

### Task 7: Factory in the status bar

**Files:**
- Modify: `mods/c-studio-status/main.js`

**Interfaces:**
- Consumes: shared `c-studio-factory.status` (Task 6).

- [ ] **Step 1:** Left of the agents summary, when `status.on` or `status.error`: `Factory · <running>/<cap>` (+ ` · <review> in review` when > 0); the dot uses the accent color when on, the error color with the message as tooltip when `error`. When off and no error: a quiet `Factory` item only if a space is configured. Click → `openOverlay({ mod: "c-studio-factory", kind: "dialog", width: 460, height: 420 })`.
- [ ] **Step 2:** check passes; screenshot of the bar with the factory on and off.
- [ ] **Step 3: Commit** `feat(status): factory item`.

### Task 8: Docs and release prep

**Files:**
- Modify: `README.md`, `RECIPE.md`, `AGENTS.md` (repo), `CHANGELOG.md` (`[Unreleased]`)

- [ ] **Step 1:** README: a "Factory" bullet (Start/Stop from the status bar, one space and Kanzo project, agents in their own worktrees, you merge) and a short Factory section with the permission rules (what agents may and may not do) and the 2 min / 10 min hand-offs. RECIPE: the mod, its shared keys, the lease, the 0 px host. AGENTS: `cd mods/c-studio-factory && node --test test/`.
- [ ] **Step 2:** `./sync.sh`; every mod check passes; all mod test suites pass (`c-studio-tasks`, `c-studio-mc`, `c-studio-palette`, `c-studio-factory`).
- [ ] **Step 3: Commit** `docs: factory engine`. Push and release `v0.3.0` only after the user has tried it.
