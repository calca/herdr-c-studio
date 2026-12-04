# Factory – design (C-Studio 0.3)

Status: draft for review · 2026-12-04

## Why

Today you are the conductor: you pick a task, pick an agent, start it, watch it, review it, merge it. With several agents that is the bottleneck. 0.3 turns C-Studio into a small software factory: agents take tasks from the board in parallel, talk to each other through the tasks, create new tasks when they find more work, review each other, and a lead agent turns a goal into tasks. You step in at one place only: **merging into main**.

## Goals

- **Start / Stop factory** switch. Start: ready tasks get agents. Stop: no new agent starts; the ones working finish their task.
- **Goal → tasks.** You write a goal; a lead agent splits it into Kanzo tasks with dependencies (`waits_on`) and priorities. You can still add tasks by hand; the factory treats them the same.
- **Parallel work, isolated.** Each task runs in its own git worktree on its own branch, in its own tab, so parallel agents never share files.
- **Agents talk through tasks.** Comments, moves, new tasks: Kanzo is the bus. A worker that finds more work creates a task; the factory picks it up like any other.
- **Review by another agent session** (same program, preferably another model) before you see it. Problems go back to a worker with the review as a comment.
- **Merge gate.** Nothing reaches main without you. Ready work shows in Mission Control with its summary and changes; you merge (one click) or send it back.
- **Cap.** At most N agents at once (default 3, in Settings).

## Non-goals

- Running without Herdr open (no daemon). Accepted trade-off of approach A.
- Pushing, opening PRs, deploying. The factory stops at a local merge into main; pushing stays yours.
- Boards other than Kanzo in 0.3. The engine talks to the provider interface where it can, but needs `waits_on`, events and escalation, which only the Kanzo adapter has today.
- Remote machines. Local repos only in 0.3.

## Anti-goals (a failure even if it works)

- Anything merged into main, or written to the main checkout, without your click.
- More agents running than the cap, or agents still starting after Stop.
- A loop that burns the plan: review ping-pong, a lead creating tasks forever, an agent restarted again and again on a task it can't do.
- Noise: the factory must feel as calm as the rest of C-Studio. No toast per event; the dock, Mission Control and the status bar carry it.
- Work lost: a worktree removed with uncommitted changes, a task stuck in doing with no agent and no sign.

## Approaches

| | How | Trade-off |
|---|---|---|
| **A. Engine in a mod** (picked) | `mods/c-studio-factory` applies fixed rules: a ready task + a free slot → worktree, tab, agent, prompt. Moves to review start a reviewer; approved work waits for your merge. Agents only do the thinking. | Cap, Stop and merge gate are code, testable and certain; few tokens; every agent is a tab you see. Runs only while Herdr is open. |
| B. Lead agent runs everything | A long-lived agent with Kanzo and `herdr-app` starts the others. | Almost no code, but not predictable: it can exceed the cap or merge; watching the board costs tokens. Breaks the one rule you set. |
| C. Separate service | A process outside Herdr talks to Kanzo and Herdr. | Runs headless, but another thing to install, and it can't use the tabs and Mission Control you already have. |

You picked **A**: the rules that matter stay in code; intelligence goes where it's needed.

## How it works

### Roles

| Role | Who | Runs |
|---|---|---|
| Engine | the mod, no LLM | always while Herdr is open and the factory is on |
| Lead | the factory's agent program | one session per goal, until its tasks are planned |
| Worker | the factory's agent program | one per task in doing |
| Reviewer | the factory's agent program, ideally another model than the worker | one per task in review |

**One program per factory, not per role** (your rule: work uses only Copilot, personal only Claude). Settings › Factory picks the program (among installed agents) and, per role, an optional model passed as `--model` (both programs accept it); empty means the program's default. These are remembered **per space**, so a work space comes back with Copilot and a personal one with Claude. The engine never starts another program than the one set for the space. Lead and reviewer sessions count towards the cap.

### Task lifecycle on Kanzo

Kanzo's columns are fixed (backlog, todo, doing, review, done), so "ready to merge" is Kanzo's own "to you" signal: **review + escalated**.

| State | Meaning | Who moves it |
|---|---|---|
| todo | ready when everything in `waits_on` is done, `human` is false | you, the lead, a worker |
| doing | a worker has it, in its worktree | engine (claims it when starting the worker) |
| review | the worker says it's done; tests run | worker |
| review + tag `reviewing` | a reviewer has it | engine |
| review + escalated + tag `merge` | approved, waits for you | reviewer |
| todo + review comment | changes asked; any worker takes it on the same branch | reviewer |
| done | merged into main | engine, after your click |

`human: true` tasks are never taken. Backlog, if on, is never taken.

### The engine loop

The engine follows `/api/events` (cursor `last`; on `reset` it reads the board again) and, every time something changes or a slot frees up:

1. If the factory is off, do nothing new.
2. Count live factory sessions (its own record, checked against `agents()`). If below the cap:
3. Pick the next ready task of the factory's project: todo, not human, all `waits_on` done, highest priority, then board order. Reviews ready to start go before new work, so finished work flows out before new work flows in.
4. Worker: create or reuse the worktree for branch `factory/<project>-<id>` (from main the first time, the existing branch when it comes back from review), move the task to doing, open a tab in the project's space with the worker program, send the prompt (below).
5. Reviewer: open a tab in the same worktree, tag `reviewing`, send the review prompt.

When a worker or reviewer goes idle/done and its task has left its column, the engine closes its tab. Worktrees stay until merged.

### Prompts

Short, fixed templates in the mod (no free-form orchestration logic):

- **Worker:** the task ref, "read it with Kanzo `get_task`", work only in this worktree, commit on this branch, run the project's tests, then move it to review with a handoff comment (Completed / Remaining / Verified / Next step). Found more work? `create_task` in this project (with `waits_on` if it blocks). Stuck or need a human decision? review + escalated with the question.
- **Reviewer:** read the task and `git diff main...HEAD`; approve → review + escalated + tag `merge` with a summary; changes needed → todo with the review as a comment. Never merge.
- **Lead:** the goal text and the repo; plan it as tasks in the project with `waits_on` and priorities; small enough for one session each; then comment the plan on the goal task and stop.

### Goals

A goal is a Kanzo task tagged `goal` with `human: true` (so no worker takes it). Starting a goal (from the Tasks panel or Mission Control) opens a lead session on it. The lead's tasks go straight to todo: the factory starts on them if it's on.

### Repo and main (my calls)

- The factory runs on one **Herdr space** picked in Settings: its folder is the repo and its **main checkout**; factory tabs open in that space. The Kanzo project is picked next to it.
- **main** is the repo's default branch: `origin/HEAD` if set, else `main`, else `master`. Worktrees branch from it; Merge requires the main checkout to be clean **and** on it (else the card says why and Merge is disabled).

### Merge gate

Mission Control gets a **Ready to merge** section above Needs you: one card per review + escalated + `merge` task with the reviewer's summary and the diff stat. Actions:

- **Merge**: in the main checkout, `git merge --no-ff factory/<project>-<id>`; on success remove the worktree and branch, move the task to done. On a conflict: abort the merge, leave main as it was, move the task to todo with "merge conflict with main: rebase on main and resolve" (a worker takes it).
- **Changes**: opens the worktree's changes in the Changes panel.
- **Send back**: a comment box; the task goes to todo with your comment.


### Permissions (your call: free inside the worktree, with bans)

Factory agents start with their program's permission flags so they don't stop at every command:

- **Allowed without asking:** edit files and run commands inside the worktree (build, tests, `git add/commit` on its branch), and Kanzo's MCP tools.
- **Banned:** `git push`, `git merge`, `git rebase` onto or `git checkout`/`git switch` to the default branch, `git worktree`, `git branch -D`, `rm -rf`, anything outside the worktree. Copilot: `--allow-tool` / `--deny-tool`; Claude: `--permission-mode acceptEdits` plus `--allowedTools` / `--disallowedTools`. The exact flags per program live in one table in the mod.
- **Still asking:** whatever a program asks anyway shows in Mission Control as Needs you (and can be answered there). A factory agent blocked for more than 10 minutes: its task goes to you, escalated, with the question.

### Safety and limits

- **Cap** counts every factory session (lead, worker, reviewer). Your own sessions don't count.
- **Stop** blocks new sessions only. A second switch in the same menu, "Stop now", closes factory sessions after asking (their work stays in the worktree).
- **Loops:** a task's review rounds are counted (from its comments); after 3, it goes to you (escalated) instead of back to todo. A task whose worker ended without moving it (agent idle/done and task still in doing for 2 minutes) goes to you, escalated, with "the agent stopped without finishing". A goal's lead may create at most 15 tasks per goal (in the prompt, and the engine escalates the goal beyond that).
- **Restart:** sessions are recorded (task ↔ terminal ↔ worktree) in shared state; after a Herdr restart the engine reattaches live ones and treats missing ones as stopped.

### Where you see it

- **Status bar:** "Factory on · 3/3 running · 1 to merge"; click to switch on/off.
- **Dock:** factory tabs live in the project's space like any tab, with the task ref as their name (`web-app#12 · worker`).
- **Mission Control:** the new Ready to merge section; factory agents as normal cards.
- **Settings › Factory:** the Herdr space (its folder is the repo; my call), the Kanzo project, cap, the agent program and a model per role (all remembered per space). Worktrees go under Herdr's `worktrees.directory`.

## Constraints

- Herdr mod APIs: `exec` (git, hc), `run`/`herdr-app do` (`tab.new`, `tab.close`), `agents()`, shared state, `cx.sleep` timers (no `setTimeout`).
- Kanzo HTTP API (board, tasks, comments, `PATCH` fields incl. `escalated`, `tags`, `status`) and `/api/events`. Agents need Kanzo's MCP server configured in Copilot and Claude.
- Agent start-up as in `c-studio-tasks/agent.js` (`sessionArgs`, wait for the agent before `hc send`).
- Pure logic (picking the next task, counting rounds, lifecycle transitions) lives in plain modules with `node --test` tests, like `c-studio-tasks`.
- One factory project at a time in 0.3.

## Delivery

Three releases, each usable on its own; one plan per release:

1. **0.3.0 Engine:** Settings › Factory, Start/Stop, cap, worktrees, workers on ready tasks, stuck detection, restart, status bar.
2. **0.3.1 Review and merge:** reviewer sessions, review rounds, Ready to merge in Mission Control, merge and conflicts.
3. **0.3.2 Lead:** goals, lead sessions, task limit.

## Left to the builder

- Exact prompt wording (within the rules above).
- Module split inside the mod, the record format in shared state, event-loop details.
- Card and status bar visuals, following the existing C-Studio look.
