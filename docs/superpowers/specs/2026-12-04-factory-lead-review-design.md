# Factory: lead, review and merge (0.3.0, part two)

Builds on [2026-12-04-factory-design.md](2026-12-04-factory-design.md) (the engine, shipped on main) and on Mission Control's Factory view (Agents | Factory, board Queue · Working · Review · Needs you). That spec split this work into 0.3.1 (review and merge) and 0.3.2 (lead). **Both now ship in 0.3.0**: an engine that only runs tasks you typed is half a feature.

## Why

You want a real software factory: you give a goal, a lead agent turns it into tasks, workers do them in parallel, reviewers check them, and you only decide what reaches main. Today the engine runs ready tasks only; you are still the planner and the reviewer.

## Goals

- **Goal → lead.** You write a goal (title + description). A lead agent plans it as Kanzo tasks with priorities and `waits_on`, then **stays listening** until the goal is finished: it answers workers' technical questions, adds tasks when work turns up, and hands you only what needs a person.
- **Goals in a queue, filling free slots.** Several goals can wait; a new lead starts only when there is a free slot and nothing ready to take, so a second goal fills the gaps left by the first one's dependencies.
- **Review by an agent.** A task a worker moves to review gets a reviewer session; approved work goes to you, changes go back to todo.
- **Merge gate in Mission Control.** Approved work shows as a card with summary and diff stat: **Merge**, **Changes**, **Send back**.
- You can still add plain tasks by hand; the factory treats them as before.

## Non-goals

- Agents merging, pushing, or rebasing main (unchanged ban).
- More than one Kanzo project per factory.
- Editing the plan from the UI (you edit tasks in Kanzo / the Tasks panel).

## Anti-goals (a failure even if it works)

- Leads burning tokens while nothing happens (a lead is woken by events, never polls).
- Review ping-pong or a lead creating tasks forever.
- Main left dirty or half-merged after a conflict.
- Slots full of leads and no workers.

## Approaches (how the lead "listens")

| | How | Trades off |
|---|---|---|
| **A. Long session, woken by the engine** (picked) | The lead lives in a tab. On each event about its goal the engine types a short message into its terminal. | Keeps its reasoning; visible and you can talk to it. The conversation grows; if the session dies it must be resumed. |
| B. Fresh lead per event | Each event opens a new session that reads the goal and comments, decides, exits. | Robust, no growing context; slower and more tokens per event, no lead tab to follow. |
| C. Lead polls Kanzo itself | A looping agent reads the board. | No engine code; burns tokens and is unpredictable, against "the rules that matter stay in code". |

You picked **A with B as a fallback**: if the lead's session is gone while its goal is open, the engine starts a new lead and hands it the goal plus its **Plan** comment (the lead keeps one comment titled "Plan" on the goal up to date after every decision).

## How it works

### Kanzo model

- **Goal:** a task tagged `goal`, `human: true`, in the factory's project. Its title and description are what you wrote. Status: todo (queued) → doing (lead running) → review + escalated (finished, summary for you) → done (you close it).
- **Goal's tasks:** created by its lead, tagged `g<id>` (e.g. `g33` for goal `#33`). This tag is how the engine routes events and counts progress.
- **Task lifecycle** (states the engine reads):

| State | Meaning | Next |
|---|---|---|
| todo | ready when `waits_on` is done and not human | engine starts a worker |
| doing | a worker has it | worker → review, or asks |
| review + tag `ask` | a worker (or the engine, on idle/stuck) has a question | goal task: its lead answers; plain task: escalated to you |
| review (no factory tag) | worker finished | engine starts a reviewer, tags `reviewing` |
| review + `reviewing` | reviewer working | reviewer → `merge` or todo |
| review + escalated + `merge` | approved, waits for you | you: Merge / Send back |
| review + escalated (no `merge`) | needs a person | Needs you |
| done | merged | — |

- Review rounds are counted from reviewer comments (a fixed first line, e.g. `Review: changes requested`); after **3** the task goes to you (escalated) instead of back to todo.

### Scheduling (one pass of the engine, per free slot)

Order: **reviews first, then workers, then new leads.** A new lead starts only if: a free slot remains, no task is ready, a goal is queued (todo, tag `goal`, by priority then board order), and fewer than **2** leads are alive. All sessions (lead, worker, reviewer) count towards the cap. Live goals' leads are never closed for being idle; a lead **blocked** on a prompt for 10 minutes escalates its goal to you.

### The lead

- **Start:** a tab named `<ref> · lead` in the factory space, in its own worktree (see decision 7; it never edits files: it plans and answers). Prompt: the goal ref; read it with `get_task`; read the repo; create tasks tagged `g<id>` with priorities and `waits_on`, small enough for one session each, at most **15** per goal; keep a "Plan" comment on the goal; answer questions only when technical, otherwise escalate to the user; never edit code, never merge.
- **Wake-ups:** the engine sends a one-line message when something happens to a `g<id>` task: `#35 asks: <first line>`, `#34 approved, waiting for merge`, `#36 merged`, `#37 sent back by you: <comment>`, `#38 stuck: <reason>`. Messages are queued while the lead is working and sent together when it is idle.
- **Answers:** technical → the lead comments on the task, removes `ask`, moves it to todo (a worker resumes it on the same branch). Product, money, licences, security or anything it can't decide → it sets escalated (Needs you, card says "from the lead").
- **More work:** it can create tasks (same tag, same limit). Beyond 15 the engine escalates the goal.
- **End:** when every `g<id>` task is done, the engine wakes it with "all tasks merged"; it writes a summary, moves the goal to review + escalated, and the engine closes its tab.
- **Fallback:** goal in doing, lead session gone → start a new lead with "resume: read the Plan comment".

### The reviewer

- Tab `<ref> · review` in the task's worktree, model `models.reviewer`. Prompt: read the task and `git diff <main>...HEAD`, run the tests; approve → `update_task` review + escalated + tags `merge` with a short summary; changes → todo with a comment starting `Review: changes requested`. Never merge, never edit code.
- A reviewer that goes idle with the task still `reviewing` for 2 minutes: escalate (as today for workers).

### Plain tasks you add

Unchanged, plus review and merge. A plain task's `ask` goes straight to you (escalated), since no lead owns it.

### Merge gate

- **Merge:** in the main checkout (must be clean and on the default branch, else the card says why and Merge is disabled): `git merge --no-ff factory/<project>-<id>`. Success → remove worktree and branch, task done, wake its lead. Conflict → `git merge --abort`, main unchanged, task to todo with "merge conflict with main: rebase on main and resolve" (a worker takes it).
- **Changes:** shows what the branch changes (files and diff stat; opening the full diff is the builder's call, see below).
- **Send back:** a short comment; task to todo with it; wakes the lead.
- The click is a request in shared state (like Stop now); the factory engine (leader) does the git work and reports errors in its status.

## Where you see it (Mission Control › Factory)

Picked in the browser mockups: **view A**.

- Header: project · "N of cap agents" · **＋ New goal** button · gear · switch. Palette (cmd+K) also has **New goal…**. Both open the same sheet: title, description (multi-line), Cancel / **Start goal** ("starts when a slot is free").
- Goals row (only when there is at least one): a pill per open goal with a progress bar `done/total` of its `g<id>` tasks and its state (lead active, queued, finished).
- Board, four columns: **Queue · Working · To merge · Needs you** (today's Review column becomes To merge; reviewers show in Working as "reviewer"). Working shows lead, worker and reviewer cards with their role. To merge cards: title, summary, `+added −removed`, Merge / Changes / Send back. Needs you cards say who asks (worker, lead, engine).
- Status bar: "Factory on · 3/4 · 1 to merge".

## Constraints

- Same as the engine spec: Herdr mod APIs (`exec`, `herdr-app do`, `agents()`, shared state), Kanzo REST + MCP (REST ignores `escalated`/`author`, so those go through MCP `update_task`, as `kanzo.escalate` does today).
- Pure logic (scheduling, routing events to leads, round counting, goal progress) in plain modules with `node --test` tests.
- One program per space (Copilot for work, Claude for personal); models per role are already in settings (`worker`, `reviewer`, `lead`).
- Same permission bans for every role.

## Decisions from the builder check (my calls)

1. **Leads and a small cap.** At most `min(2, cap − 1)` leads, so at least one slot always stays for workers and reviewers. With cap 1 no goal starts; the goals row says "a goal needs at least 2 agents".
2. **Stuck goal tasks go to the lead, with a limit.** Idle/blocked/stopped workers on a `g<id>` task get `ask` and the lead is woken (`#38 stuck: <reason>`). The engine counts its own "stuck" comments per task; at the **2nd** it escalates to you instead (no endless restarts). Plain tasks escalate to you at once, as today.
3. **Finished vs escalated goal.** The lead ends a goal with review + escalated + tag `finished`; the engine closes the lead's tab only then. A goal escalated for any other reason (15-task limit, lead blocked) keeps its lead session; you answer with a comment and move the goal back to **doing**, and the engine wakes the lead with "you answered on the goal". You close a finished goal by moving it to done.
4. **Workers only ask.** The worker prompt changes from "review + escalated" to "review + tag `ask` with your question". The engine routes: goal task → its lead; plain task → escalated to you.
5. **Follow-up tasks inherit the goal.** The worker prompt says: tasks you create get your task's `g<id>` tag (if it has one). They count towards the 15 and keep the goal open until done.
6. **Who asks, and answers back.** Who asks is a tag: the lead escalates with tag `lead`, the engine's own escalations carry `factory`, otherwise it is the worker. Cards read the tag; no comment fetching. When you move a `g<id>` task you answered from Needs you back to todo, the engine wakes its lead with `#35 answered by you`.
7. **Permissions per role.** The lead runs in its own worktree on `factory/<project>-goal-<id>` (from the default branch), never in the main checkout, so "nothing written to main without your click" still holds; it gets shell (with the bans) and Kanzo, no `write`. The reviewer gets shell and Kanzo, no `write`. Workers unchanged. `argvFor` takes a role.
8. **Stop and Stop now.** Stop (switch off): no new sessions of any role; live leads keep answering. Stop now: closes every session including leads; goals stay in doing. When the factory comes back on, a goal in doing without a lead is resumed through the Plan fallback before new goals, within the lead limit (not subject to "nothing ready").

## Left to the builder

- Exact prompts and wake-up message wording.
- How Changes shows the diff (inline file list in the card vs switching to the main layout's Changes panel on the worktree).
- Whether goal creation uses MCP `create_task` or a REST call.
- How to detect "lead idle" for delivering queued messages (agent status from `agents()`).
- Delivery: one plan, tasks ordered so review + merge land before the lead.
