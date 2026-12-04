# Factory: lead, review and merge — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Goals planned and followed by a listening lead agent, agent review of finished work, and a merge gate in Mission Control's Factory view.

**Architecture:** The engine in `mods/c-studio-factory` stays the only thing that starts sessions and touches git; new pure modules decide (`plan.js` extended with roles, `goals.js` for routing and wake-ups, `merge.js` for git), `main.js` executes. Mission Control and the palette only write requests to shared state; the leader engine carries them out and publishes the board in `c-studio-factory.status`.

**Tech Stack:** Herdr mod JS (gpui-kit, gpui-base, `herdr` APIs), Kanzo REST + MCP, git, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-04-factory-lead-review-design.md` (builds on `docs/superpowers/specs/2026-12-04-factory-design.md`).

## Global Constraints

- Work in the live folder `~/.config/herdr-app/mods/…`, then `./sync.sh` copies into the repo `~/Developer/herdr-c-studio`. Tests: `cd <mod> && node --test test/*.mjs`. Mod check: from `~/.config/herdr-app`, `herdr-app check mods/<mod>`.
- One program per space (`copilot` or `claude`); models per role from `configFor(store, space).models.{worker,reviewer,lead}`.
- Cap counts every factory session (lead, worker, reviewer). Leads ≤ `min(2, cap − 1)`; cap 1 → no goal starts.
- Order per pass: reviews, then workers, then leads.
- Tags: `goal` (goal task, `human: true`), `g<id>` (goal's tasks, e.g. `g33`), `ask`, `reviewing`, `merge`, `finished`, `lead`, `factory`.
- Limits: 15 tasks per goal; 3 review rounds; 2nd "stuck" on a goal task → to you; leads blocked 10 min → goal escalated; idle 2 min / blocked 10 min / start grace 60 s as today.
- Branches: workers/reviewers `factory/<project>-<id>`; lead `factory/<project>-goal-<id>`. Agents never push, merge, rebase, checkout/switch, `git worktree`, `git branch -D`, `rm -rf` (`DENIED` in `launch.js`). Lead and reviewer get no file `write`.
- Kanzo REST ignores `escalated`, `author`; set those (and tags with them) through MCP `update_task`.
- UI copy in English, like the rest of C-Studio. Shortcuts in docs written with words (cmd, shift).
- Don't commit visual changes before the user has seen them (AGENTS.md); engine tasks may commit as they go.

## Review Focus

- Worker and reviewer on the same task: sessions keyed by `ref` alone drop both when one ends → key by `ref` + `role` (Task 2 test `withoutSession keeps the other role`).
- A lead's goal deleted or moved to done by hand while the lead runs → close the lead, forget it, no restart (Task 3 test `goal gone closes its lead`).
- Merge clicked while the main checkout is dirty or on another branch → nothing touched, card says why (Task 5 test `dirty main blocks merge`).
- Factory switched off with a lead mid-goal, then on again → one lead resumes, no duplicate (Task 3 test `resume lead once after stop now`).
- Kanzo down during a merge: git merged but task not moved → next pass sees branch merged and finishes the move (Task 5 test `already merged branch completes`).

---

### Task 1: Kanzo client — MCP update, create, and comments

**Files:**
- Modify: `mods/c-studio-factory/kanzo.js`
- Test: `mods/c-studio-factory/test/kanzo.test.mjs`

**Interfaces:**
- Produces:
  - `kanzo.mcp(tool: string, args: object) -> Promise<object>` — one MCP session per call (initialize, initialized, tools/call, DELETE with a 5 s timeout); throws `Kanzo: <message>` on error. `escalate(ref, comment)` becomes `mcp("update_task", {id: ref, status: "review", escalated: true, comment})`.
  - `kanzo.update(ref, fields) -> Promise<void>` — `mcp("update_task", {id: ref, ...fields})`; `tags` passed as an array is joined with `,`.
  - `kanzo.create({project, title, description, tags, human, priority, waits_on}) -> Promise<{ref}>` — `mcp("create_task", …)`; the ref is parsed from the tool's text (`<project>#<n>`).
  - `toTask` also returns `description` (string, `""` if absent).
  - `kanzo.lastComment(ref) -> Promise<string|null>` — `mcp("get_task", {id: ref})`, the last comment's body (for the reviewer's summary on To-merge cards).

- [ ] **Step 1: Write failing tests** `mcp sends initialize then tools/call and deletes the session`, `update joins tag arrays`, `lastComment returns the last comment`, `create returns the new ref` (fake fetch returning SSE `data: {"jsonrpc":"2.0","id":2,"result":{"content":[{"type":"text","text":"Created p#41"}]}}` → `{ref: "p#41"}`), `mcp DELETE gives up after 5 s` (fake fetch that never resolves for DELETE; call resolves).
- [ ] **Step 2: Run** `node --test test/kanzo.test.mjs` → the new tests fail.
- [ ] **Step 3: Implement** by extracting the existing `escalate` body into `mcp`; keep `escalate` as a wrapper.
- [ ] **Step 4: Run** → all kanzo tests pass.
- [ ] **Step 5: Commit** `factory: Kanzo MCP update/create`.

### Task 2: Roles in sessions and launch

**Files:**
- Modify: `mods/c-studio-factory/engine.js`, `mods/c-studio-factory/launch.js`
- Test: `test/engine.test.mjs`, `test/launch.test.mjs`

**Interfaces:**
- Produces:
  - `buildSession(task, wt, reply, now, role = "worker")`; session `{ref, id, role, terminal, tab, worktree, branch, started, goal?}` (`goal` = goal id for leads).
  - `sameSession(a, b) = a.ref === b.ref && a.role === b.role`; `withoutSession(sessions, s)` uses it.
  - `tabName(task, role)` → `` `${task.ref} · ${role}` `` (`worker`, `review`, `lead`).
  - `argvFor(program, role, model, prompt)`: worker as today; `reviewer` and `lead` drop `--allow-tool write` (copilot) and use `--permission-mode default` with `--allowedTools Bash mcp__kanzo` (claude). Same `DENIED` for all.
  - Lead branch `` `factory/${task.project}-goal-${task.id}` ``; `ensureWorktree({repo, root, task, exec, branch?, path?})` accepts an explicit branch/path for the lead (path `<root>/<repo>/factory-<project>-goal-<id>`).
  - `workerPrompt(task, wt)`: question → "move the task to review with tag ask and your question in the comment" (no escalated); new tasks → "give them the tag g<id> too" when the task has a `g<id>` tag.
  - `reviewerPrompt(task, wt, base)`: read task, `git diff <base>...HEAD`, run tests; approve → `update_task` status review, escalated true, tags `merge` (keep `g<id>`), comment = summary; changes → status todo, comment starting `Review: changes requested`. Never edit, never merge.
  - `leadPrompt(goal, wt, {resume})`: plan the goal as tasks in the project tagged `g<id>` with priorities and `waits_on`, at most 15; keep one comment titled `Plan` up to date; when woken, answer technical questions on the task (comment, remove `ask`, status todo) or escalate (escalated true, tag `lead`); never edit code or merge; when told "all tasks merged", comment a summary and set the goal to review + escalated + tag `finished`. `resume: true` adds "you are resuming: read the Plan comment first".

- [ ] **Step 1: Write failing tests** `withoutSession keeps the other role`, `tabName per role`, `reviewer and lead argv have no write (copilot, claude)`, `lead worktree path and branch`, `worker prompt asks with tag ask and passes g tag`, `lead prompt mentions 15, Plan, finished; resume variant`.
- [ ] **Step 2: Run** `node --test test/*.mjs` → new tests fail.
- [ ] **Step 3: Implement** in `engine.js` and `launch.js`; update callers in `main.js` to pass `"worker"`.
- [ ] **Step 4: Run** → all pass (existing ones updated for the new `argvFor` signature).
- [ ] **Step 5: Commit** `factory: roles for sessions, argv and prompts`.

### Task 3: Planner — reviews, leads, asks

**Files:**
- Modify: `mods/c-studio-factory/plan.js`
- Create: `mods/c-studio-factory/goals.js`
- Test: `test/plan.test.mjs`, `test/goals.test.mjs`

**Interfaces:**
- Produces (`goals.js`):
  - `goalOf(task) -> number|null` from a `g<id>` tag.
  - `goalsOf(tasks) -> [{ref, id, title, state: "queued"|"running"|"finished"|"waiting", done, total}]` (state from status/tags: todo → queued, doing → running, review+`finished` → finished, review+escalated → waiting), ordered priority then position.
  - `leadCap(cap) = cap < 2 ? 0 : Math.min(2, cap - 1)`.
  - `wakeups(prev: Map<ref, task>, tasks, leads) -> [{goal, text}]` — per `g<id>` task transition: → review+`ask` `#<id> asks: <first comment line or title>`; → review+`merge` `#<id> approved, waiting for merge`; → done `#<id> merged`; review→todo after your Send back `#<id> sent back by you`; escalated→todo by you `#<id> answered by you`; all goal tasks done → `all tasks merged`; goal escalated→doing `you answered on the goal`. Only for goals with a lead.
- Produces (`plan.js`): `plan({on, cap, tasks, sessions, agents, skip, now, counts})` returns actions:
  - `{kind:"start", task, role:"worker"}`, `{kind:"start", task, role:"reviewer"}`, `{kind:"start", task: goal, role:"lead", resume}`
  - `{kind:"close", session}`, `{kind:"forget", session}`, `{kind:"escalate", session, reason}` (as today; for a `g<id>` task with `counts[ref].stuck < 1` it becomes `{kind:"ask", session, reason}`)
  - `{kind:"route", task}` — review+`ask` on a plain task (no `g<id>`, or goal without lead) → engine escalates it with tag `factory`
  - `{kind:"tag", task, add?: string[], remove?: string[]}` (reviewer start adds `reviewing`)
  - `{kind:"too-many", goal}` — more than 15 `g<id>` tasks.
  - `counts` = `{[ref]: {rounds, stuck}}` from shared state (Task 4 maintains it); a task with `rounds ≥ 3` coming back to todo from review → `{kind:"escalate-task", task, reason:"rounds"}` instead of being started.
  - Sessions per role: worker live while task doing; reviewer while task review+`reviewing`; lead while goal doing (idle never escalates a lead; blocked 10 min → `{kind:"escalate-goal", session}`). Goal done, deleted or `finished` → close + forget lead.
  - Starts in order reviews (review, no `ask`/`merge`/`reviewing`, not escalated) → workers (ready as today; `g`-tagged tasks included) → leads (only when no worker start happened this pass and nothing ready; goals in doing without a live lead first, `resume: true`; then queued goals), respecting `leadCap(cap)` and `cap`.

- [ ] **Step 1: Write failing tests** in `test/goals.test.mjs`: `goalOf reads g tag`, `goalsOf progress and states`, `leadCap 1→0, 2→1, 3→2, 5→2`, `wakeups for ask, approved, merged, sent back, answered, all merged`, `no wakeups for plain tasks`. In `test/plan.test.mjs`: `review starts before workers`, `reviewer tags reviewing`, `lead starts only when nothing ready and a slot is free`, `at most leadCap leads`, `cap 1 never starts a lead`, `idle lead is not escalated`, `blocked lead escalates its goal`, `goal gone closes its lead`, `resume lead once after stop now` (goal doing, no lead session → one `start lead resume:true`, second pass with the new session → none), `stuck goal task asks the lead first, then escalates`, `third review round escalates`, `plain ask is routed to you`, `more than 15 goal tasks → too-many`.
- [ ] **Step 2: Run** → new tests fail.
- [ ] **Step 3: Implement** `goals.js` and extend `plan.js`; keep existing tests green.
- [ ] **Step 4: Run** `node --test test/*.mjs` → all pass.
- [ ] **Step 5: Commit** `factory: plan reviews, leads and asks`.

### Task 4: Engine — execute roles, wake leads, counts, requests

**Files:**
- Modify: `mods/c-studio-factory/main.js`, `mods/c-studio-factory/engine.js`
- Test: `test/engine.test.mjs`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces:
  - Shared keys: `c-studio-factory.counts` `{[ref]: {rounds, stuck}}`; `c-studio-factory.inbox` `{[goalId]: string[]}`; `c-studio-factory.requests` `[{id, kind: "goal"|"merge"|"sendback", ref?, title?, description?, comment?, at}]` (writers append; the leader removes handled ones by `id`); `c-studio-factory.results` `{[id]: {ok, error?}}`.
  - `nextCounts(counts, prevTasks, tasks, actions) -> counts` (pure, `engine.js`): `rounds++` when a task goes review+`reviewing` → todo; `stuck++` on each `ask`/`escalate` action the engine took for it.
  - `deliver(inbox, leads, agents) -> {send: [{terminal, text}], inbox}` (pure): for each lead whose agent is `idle` or `done`, join its queued lines with `\n` into one message, prefixed `Factory update:`.
  - Execution in `runStep`: `start` by role (`startWorker` generalised to `startSession(task, role, …)`: reviewer reuses the task's worktree; lead uses its goal worktree and moves the goal to doing); `ask` → `kanzo.update(ref, {status:"review", tags:[...tags, "ask","factory"], comment: escalationComment(...)})`; `route` → `kanzo.update(ref, {escalated:true, tags:[...tags,"factory"]})`; `tag` → `kanzo.update`; `escalate-goal`/`too-many`/`escalate-task` → `kanzo.escalate` with a reason comment and tag `factory`; wake-ups from `wakeups(prev, tasks, leads)` appended to the inbox, then `deliver` sends with `hc send <terminal> <text>`.
  - Requests: `goal` → `kanzo.create({project, title, description, tags:["goal"], human:true})`; `merge`/`sendback` → Task 5.
  - Stop now also closes leads; goals stay doing.

- [ ] **Step 1: Write failing tests** `nextCounts counts review rounds`, `nextCounts counts stuck`, `deliver waits for an idle lead and joins lines`, `deliver leaves the inbox of a working lead`.
- [ ] **Step 2: Run** → fail.
- [ ] **Step 3: Implement** helpers in `engine.js`, wiring in `main.js` (keep `prev` tasks in memory per leader; reset on leadership change).
- [ ] **Step 4: Run** all tests → pass; `herdr-app check mods/c-studio-factory` → passed.
- [ ] **Step 5: Commit** `factory: run reviewers and leads, wake leads, handle requests`.

### Task 5: Merge gate in the engine

**Files:**
- Create: `mods/c-studio-factory/merge.js`
- Modify: `mods/c-studio-factory/main.js`
- Test: `test/merge.test.mjs`

**Interfaces:**
- Produces:
  - `mergeCheck({repo, base, exec}) -> {ok: true} | {ok: false, why}` — clean (`git status --porcelain` empty) and `git symbolic-ref --short HEAD` equals `base`; `why` texts: `main checkout has uncommitted changes`, `main checkout is on <branch>, not <base>`.
  - `mergeBranch({repo, base, branch, exec}) -> {result: "merged"|"already"|"conflict", error?}` — `already` when `git merge-base --is-ancestor <branch> <base>`; else `git merge --no-ff --no-edit <branch>`; on non-zero, `git merge --abort` and `conflict`.
  - `cleanupBranch({repo, path, branch, exec})` — `git worktree remove --force <path>` then `git branch -D <branch>` (engine only; agents stay banned).
  - `diffStat({repo, base, branch, exec}) -> {added, removed, files}` from `git diff --shortstat <base>...<branch>`.
  - Engine on `merge` request: check → merge → `merged|already`: cleanup, `kanzo.update(ref, {status:"done", tags: tags without merge})`; `conflict`: `kanzo.update(ref, {status:"todo", tags: without merge, comment:"merge conflict with main: rebase on main and resolve"})`; blocked: result `{ok:false, error: why}`. `sendback`: `kanzo.update(ref, {status:"todo", tags: without merge, comment})`.
  - Status gets `diffStat` per To-merge card (cached by branch head sha).

- [ ] **Step 1: Write failing tests** (fake `exec` recording argv): `dirty main blocks merge`, `wrong branch blocks merge`, `clean merge`, `conflict aborts`, `already merged branch completes`, `diffStat parses shortstat`.
- [ ] **Step 2: Run** → fail.
- [ ] **Step 3: Implement** `merge.js`; wire requests in `main.js`.
- [ ] **Step 4: Run** all tests → pass; check passes.
- [ ] **Step 5: Commit** `factory: merge gate`.

### Task 6: Board data for Mission Control

**Files:**
- Modify: `mods/c-studio-factory/engine.js`
- Test: `test/engine.test.mjs`

**Interfaces:**
- Produces: `buildStatus({on, sessions, cap, tasks, error, stats, summaries, results})` → `{on, running, cap, toMerge, error, queue, working, merge, needs, goals, leadCap, results}`:
  - `queue`: ready todo tasks as today (goal tasks excluded).
  - `working`: one card per session `{ref, id, title, role, terminal}`.
  - `merge`: review + escalated + `merge` → card + `summary` (first line of `kanzo.lastComment`, cached per ref by the engine, passed in as `summaries[ref]`) + `stats[ref]` `{added, removed}`.
  - `needs`: escalated without `merge`/`finished`, plus finished goals; each with `from: "lead"|"factory"|"worker"` from tags and `goal` flag.
  - `goals`: `goalsOf(tasks)` without done ones.
  - `toMerge` = `merge.length` (status bar). Replaces `review`, `reviews`, `doing`.
  - Each column ≤ 8 (`COLUMN_MAX`).

- [ ] **Step 1: Update/write tests** `merge column holds approved tasks with stats`, `needs says who asks`, `goals with progress`, `working lists roles`; remove the old `reviews`/`doing` expectations.
- [ ] **Step 2: Run** → fail.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** → pass.
- [ ] **Step 5: Commit** `factory: board for goals and merge`.

### Task 7: Mission Control Factory view, palette, status bar

**Files:**
- Modify: `mods/c-studio-mc/main.js`, `mods/c-studio-palette/main.js`, `mods/c-studio-status/main.js`
- Test: `mods/c-studio-mc/test/*.mjs` (existing must stay green), visual check with `herdr-app shot`.

**Interfaces:**
- Consumes: status from Task 6; requests key from Task 4.
- Produces:
  - Header: project · "N of cap agents" · **＋ New goal** (glass pill like the gear) · gear · switch.
  - New goal sheet (inside MC, centered card over the board, like the settings sheet): Title input, Description multi-line input, footer note "Starts when an agent is free" (or "A goal needs at least 2 agents" when `leadCap` is 0), Cancel / **Start goal** (accent, disabled with empty title). Enter in title → focus description; cmd+Enter submits; Esc cancels. Submit appends a `goal` request.
  - Goals row under the header when `goals.length`: pill per goal: dot (accent running, muted queued, blocked waiting, done color finished), title, 60 px progress bar, `done/total`, state word.
  - Columns: **Queue · Working · To merge · Needs you**. Working cards show role (`lead · listening`, `worker · 4m`, `reviewer · 1m`); click goes to the tab. To merge cards: title, `#id`, `+added −removed` in done/blocked colors, buttons **Merge** (accent), **Changes**, **Send back**; Send back expands an inline comment input + Send. Merge disabled with the engine's `why` as note if the last result for it failed. Changes switches to the `c-studio` layout and focuses the task's worker/reviewer tab if any, else opens the worktree folder in a new tab (`tab.new` with `folder`). Needs you cards: note `from the lead` / `from the factory` / `asks` (worker) / `goal finished`.
  - Shared `c-studio-mc.newGoal` (timestamp): when newer than the last seen, MC opens the sheet. Palette gets **New goal…** (sets `c-studio-mc.view = "factory"`, `c-studio-mc.newGoal = Date.now()`, `layout.switch` to `c-studio-mc`). cmd+N in the Factory view opens the sheet.
  - Status bar Factory text: `Factory · running/cap` plus ` · N to merge` when `toMerge > 0`.

- [ ] **Step 1: Implement** the view pieces above; keep the Agents view untouched.
- [ ] **Step 2: Check** `herdr-app check mods/c-studio-mc`, `mods/c-studio-palette`, `mods/c-studio-status` → passed; `node --test` in mc and palette → pass.
- [ ] **Step 3: Visual check:** open MC (`herdr-app do layout.switch '{"name":"c-studio-mc"}'`, `herdr-app do c-studio-mc.factory`), `herdr-app shot /tmp/x.png`, downscale with `sips -Z 1600`; check header, goals row, four columns, sheet open, Send back expanded. Fix, re-shoot once, delete screenshots.
- [ ] **Step 4: Show the user** and wait for OK before committing (AGENTS.md).

### Task 8: End-to-end on factory-demo, docs, commit

**Files:**
- Modify: `README.md` (Factory section: goals, lead, review, merge gate), `RECIPE.md` (Factory bullets: roles, tags, counts/inbox/requests keys, merge commands), `CHANGELOG.md` `[Unreleased]`.

- [ ] **Step 1: E2E with the user's OK** (starts real agents) on `~/Developer/factory-demo`, cap 3, Copilot: create a small goal from MC; verify lead starts, creates `g<id>` tasks; a worker finishes → reviewer → To merge; Merge → task done, worktree gone, lead woken; Send back → todo with comment; a worker `ask` reaches the lead; all tasks done → goal `finished` in Needs you, lead tab closed.
- [ ] **Step 2: Fix** what the run shows (each fix with its unit test).
- [ ] **Step 3:** `./sync.sh` in the repo; update the three docs; run all mod tests.
- [ ] **Step 4: Commit** `Factory: goals with a listening lead, agent review and merge gate`.
