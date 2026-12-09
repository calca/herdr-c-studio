# C-Studio

A calm, focused studio for Herdr.app: a macOS-style window for coding agents. A single rounded tab tray runs along the top. A spaces dock sits on the left: pinned on a big monitor, folded into an icon strip on a laptop. The terminal panes have soft edges, and a quiet status bar runs along the bottom. Warm light and dark themes follow the system. Agent status (needs you, working, ready) shows as dots and spinners everywhere, and ⌘J jumps to the next agent waiting on you.

![C-Studio](preview.png)

## What you see

Top to bottom:

- **Tab bar (48 px, window drag area).**
  - No title bar; the traffic lights sit at (18, 22).
  - Tabs are centered in one rounded tray, with at most 4 visible (fewer as the window narrows); the active tab is shown until you move the window with the arrows.
  - Borderless chevrons ‹ › (30 px, dim, faint hover) sit inside the tray, each only when tabs are hidden on that side; a click slides the window by one tab without changing the active tab. If a hidden tab on that side needs you, the chevron turns the blocked color and pulses (opacity 0.35 → 1, 1400 ms, like the tab dot).
  - The active tab is a soft pill tinted with its space's color (30% mix), with a thin space-color border and a space-colored program icon. Each tab shows its status dot first, then the agent session title or the program name.
  - Round buttons on the left of the tray:
    - ⌄ (no number, only while tabs are hidden) lists all tabs.
    - \+ opens a new terminal.
  - Round **F** / **C** / **T** buttons on the right toggle the Files / Changes / Tasks panel.
- **Body row** (10 px padding, 10 px gap):
  - **Sidebar (56–520 px).**
    - The spaces dock, one row per space: a color square with the initial, the name, and the space's tabs beneath it. Each tab row has a monochrome program icon, a name, a status dot or spinner, and an "ago" time.
    - When the dock is not pinned, it hides completely and the window edges match. A round layers toggle at the left of the tab bar (always there, in the space color while the dock is open) shows or hides it; spaces also switch with ⌃1–9, ⌃⌘↑/↓ and ⌘K; tabs with ⌃⌘←/→.
  - **Main.** The active tab's panes:
    - The pane background is `background`, with a 1 px `border` and a 1 px `accent` border on focus. Radius 14, 10 px gap; a lone pane keeps its chrome. `veil: 0.35` fades the panes you are not in.
    - Each pane has a 36 px header (`c-studio-pane`) showing:
      - the pane's name (`pane.rename`), else the program, muted, then · and the agent's session title in semibold (the tab's name, or the agent title without its " - <Agent>" suffix; left out when it only repeats the program); the repo-relative folder and git branch;
      - a spinner while working;
      - split-right, split-down, zoom and close buttons that fade in on hover.
  - **Side panel (hidden by default, 280–700 px, radius 16, no outline).** Herdr's own `files` and `changes` panels with `props: {bare: true}` (no border, radius or background of their own; 32 px header), so they sit on the panel's glass. The Tasks header matches them.
- **Status bar (36 px).**
  - Where you are: a monitor icon and "Mac" (a remote space: a server icon and the machine name) › space dot and name › session title. Click it to show or hide the spaces dock.
  - Counts in the state order: needs you, working, ready, idle (ready is separate from idle), each with its mark.
  - With the Dock badge option on, the app's Dock icon shows how many agents need you (`setBadge`; text only, the red macOS badge).
  - The branch, with ↑ahead ↓behind.
  - +N −M diff stats for the focused pane's repo.

Themes:
- `c-studio-dark`: background `#262624`, chrome `#1f1e1d`, accent `#d97757`.
- `c-studio-light`: warm off-white.
- Working is amber, blocked is lavender, done (ready) is green.
- Fonts: SF Mono 14 for the terminal, Geist for the UI.
- Terminal padding is 16×14.
- Twelve accent variants, `c-studio-{dark,light}-{blue,green,orange,pink,teal,violet}`, differ only in `accent`/`cursor`/`selection`. `c-studio-status` switches to the variant that matches the focused space's color, so the focus border follows the space.

## How it behaves

- **State vocabulary.** One word, one order, one color and one mark per state, in the dock, tab bar, switcher, status bar, Mission Control and the Factory board. Order: Needs you, (Queue,) Working, Ready / Review, Done, Idle.

  | State | Herdr session status | Kanzo status → Factory column | Color | Mark |
  |---|---|---|---|---|
  | Needs you | `blocked` | escalated task (not approved), finished goal → **Needs you** | `blocked` | dot pulsing in opacity (1.4 s) |
  | Queue | – | `todo`, ready (not human, no `waits_on`, not a goal) → **Queue** | muted | ring |
  | Working | `working` | `doing`, and a reviewer in progress → **Working** | `working` | spinning `workspace-chrome/spinner.svg` |
  | Ready (a session) | `done`: the agent finished its turn | – | `done` | solid dot |
  | Review | – | `review` + escalated + tag `merge` (approved) → **Review** | factory accent (space color, else theme accent) | solid dot |
  | Done (a task) | – | `done`, closed in the last 24 h → **Done** | `done` | solid dot |
  | Idle | `idle` | – | dim | none / dim dot |

  A session's "ready" means only that the agent finished its turn; a task's "done" means its work is merged or closed. The Factory board's internal names are unchanged (`merge`, `toMerge`, `needs`, `queue`, `working`) plus the new `done`; only the words differ ("To merge" is now Review).
  - In the status bar, clicking needs you / working / ready / idle cycles focus through those agents.
  - ⌘J goes to the next blocked agent in any space.
- **Dock:**
  - ⌘B pins or unpins it. It auto-pins when the window is ≥1500 px wide and folds below 1400 px.
  - Dragging the sidebar edge resizes it (220–520 px, remembered). Narrowing it past the minimum folds it.
  - An **All | Active** segmented control in the SPACES header (small rounded pill, faint fill, the chosen segment a little brighter, 11 pt muted text, no counters). Active hides tab rows that are idle or have no status; needs you, working and ready stay. Spaces always stay in place: one with nothing active shows only its name row. The focused tab of the active space stays even if idle. Hidden rows ease to zero height and fade (240 ms). Command-Shift-A (⇧⌘A, `c-studio-dock.filter`) and the palette ("Sessions: show active only" / "Sessions: show all") toggle it; the choice is saved in `c-studio-dock.filter` (`all` | `active`, default `all`). The rule lives in `c-studio-dock/filter.js` (tested in `test/filter.test.mjs`).
  - Clicking the active space collapses its tabs. A collapsed space shows a spinner + count of working agents and a dot + count of ready agents. Double-click is ignored.
  - Right-click a space for color and Rename…
  - Drag tabs to reorder them, or drop one on another space to move it (the process keeps running).
  - Hovering a tab shows ×.
- **Tabs:**
  - ⌘T and + open a terminal in the current folder.
  - ⌘W / × on a tab running more than a shell opens `c-studio-close`: Park (the terminal keeps running in the background), Close, or Cancel.
  - When a space's last tab goes, a "New tab" launcher (`c-studio-launch`) takes its place. The space only closes with its own ×.
- **Launcher:**
  - Terminal, or any installed agent (`knownAgents`).
  - Folder: the folder you came from, a recent folder (⌥1–5), or New worktree… (opens Herdr's `worktree` dialog).
- **Palette (⌘K / ⌘P, `c-studio-palette`):**
  - A Spotlight-style popup with fuzzy search over tabs, spaces, agents, actions and parked terminals, recent items first.
  - ⌘R renames and ⌘⌫ closes the selected item; ↵ on a parked terminal resumes it as a tab.
  - "Move tab to …" moves the focused tab to another space.
  - "Copy last answer" (when the focused pane is an agent) reads the screen with `hc read` and copies the agent's last reply: `answer.js` (`lastAnswer(text, program)`, Copilot CLI and Claude Code) drops the input box, footer and tool output, rejoins wrapped lines and dedents. Tests: `node --test` in `mods/c-studio-palette`.
  - With an empty query, tabs are sorted by Status (needs you, working, ready, the rest), Recent (the ctrl+tab order, the current tab last) or A–Z. Switch with a click or tab / shift+tab; the choice is kept in `c-studio-palette.sort`.
- **Pinned tabs (⌃⌘P, `c-studio-tabs.pin`):**
  - Pin from ⌃⌘P, the right-click menu (`c-studio-menu`, which replaces Herdr's tab menu) or "Pin tab" in the palette. The list is `c-studio.pinned`.
  - Pinning runs `tab.move` to the front of the space, after the other pinned tabs, so ⌘1–9 and prev / next follow. `keepPinnedFirst()` in `c-studio-tabs` moves a pinned tab back if a drag leaves it behind.
  - The tab bar shows a pinned tab as just its icon (the name is the tooltip) with no ×; the dock, palette and switcher add a pin. The palette lists pinned tabs first in every sort; the switcher keeps its recent order.
  - ⌘W, × or Close on a pinned tab asks first (`c-studio-close` with `pinned`).
- **Switcher (⌃Tab / ⌃⇧Tab, `c-studio-switch`):**
  - Like ⌘Tab for apps: recent tabs across all spaces, newest first, with status, program icon and space.
  - Tab / ⇧Tab (or ↑ / ↓) step while ⌃ is held; releasing ⌃ selects, Esc cancels. The list fades in after 140 ms, so a quick ⌃Tab just flips back.
  - `c-studio-tabs` records the recent order (`c-studio.recent`) and runs `switch` / `switch_back`, which open the popup or step it.
- **Panel:**
  - Toggled by F / C / T, ⇧⌘E / ⇧⌘G / ⇧⌘T, or a click on +N −M.
  - **Tasks (`c-studio-tasks`):** three screens in the panel, each replacing the last (‹ or Esc goes back):
    - List: project menu (remembered per tab in the mod's `localStorage`), icon filters All / Human / Agents, full-width status chips; rows are title, then priority dot, #id and (with All projects) the project; Human / Agents icon on the right edge, comment count beside it.
    - Task: status chips and an Agents | Human switch (both saved at once, rolled back if the provider refuses), description (700 characters, then "Read more in the board ↗"), comments; reply (⌘↵) and Chat / New session stay at the bottom, under "Factory · <role> at work" and Open session while the factory has a live session on the task. A goal (Kanzo tag `goal`) lists its tasks after the description (the provider's `children(project, id)`: tag `g<id>`, oldest first) under "Tasks n/m done", each with Mission Control's mark (`childState` in `goal.js`: pulsing `blocked` dot for Needs you, i.e. escalated without `merge`; spinner for doing; accent dot for review; `done` dot; muted ring for todo), title, #id and a word (needs you, working, review, done, queued or "after #n"). A click opens the task in place; ‹ (or Esc) walks back to the goal through a small stack, also in Mission Control.
    - Settings (gear): the provider and its address.
    - Data comes from a provider adapter (`providers/<name>.js`; Kanzo talks to its HTTP API, live through `/api/events`). The address is `url` in `providers.json`, else the `port` in `~/kanzo/config.toml`, else 4242; `/api/ping` must answer `kanzo`.
    - Chat sends the task prompt to the agent in the active tab (`hc send`, which presses Enter itself); it is off when that tab runs a plain shell. New session opens a tab with that tab's agent (`herdr-app do tab.new`), waits up to 10 s for it to report, then sends the prompt; beside a shell it opens a terminal and types nothing.
  - Its state is remembered per space, and it folds when the window is narrower than 1100 px.
  - If dock + panel would leave the terminal under 900 px, opening the panel folds the dock (`c-studio.dock-yielded`); closing the panel pins it again, unless the dock was toggled meanwhile. `c-studio-tabs` publishes the window size (`c-studio.viewport`) from its render pass.
- **Factory (`c-studio-factory`):** an engine for Kanzo tasks, one space and one program (`copilot` or `claude`) at a time.
  - Host: a layout block of `px: 0` (`id: factory`, in `c-studio.json`), invisible, that runs a 5 s loop. Opened as a dialog (`mod.open`, from the palette or Mission Control's gear) it is the settings only; the on/off switch lives in Mission Control's Factory header. Off while sessions exist opens a popover under it (`switchClick` in `c-studio-mc/factory.js`): Let them finish (default, Enter) sets `on: false`; Stop now (red, `ansi1`) runs `c-studio-factory.stop-now`; Esc or a press outside cancels.
  - Lease: the loop runs in one window only. The owner writes `c-studio-factory.lease` `{owner, at}` each tick; another host takes over once it is 6 s old.
  - Plan: `plan.js` is a pure function from tasks, sessions and agents to actions (start, close, escalate, forget). Ready = todo, not human, no `waits_on`, not tagged `goal`; priority order; at most `cap` live agents. Idle or done for 2 min, blocked for 10 min, or gone → escalate to review; a fresh agent has 60 s grace.
  - Launch: `git worktree add -b factory/<project>-<id>` under Herdr's `worktrees.directory`, a tab named for the task, then the program with the worker prompt. Copilot: `--allow-tool shell|write|kanzo`, `--deny-tool shell(<cmd>)`, `-i <prompt>`. Claude: `--permission-mode acceptEdits`, `--allowedTools Bash mcp__kanzo`, `--disallowedTools Bash(<cmd>:*)`, `--` and the prompt (the `--` keeps the tool lists from swallowing it); its trust dialog is pre-accepted for the worktree in `~/.claude.json`. Denied: `git push|merge|rebase|checkout|switch|worktree`, `git branch -D`, `rm -rf`.
  - Settings (project, program, cap, models) are per space, in the shared key `c-studio-factory`. The dialog is a settings sheet: grouped rows with pop-up menus (space, project), a segmented control (program), a stepper (cap) and folded Models.
  - Board: `boardOf` in `engine.js` adds `queue`, `working`, `merge`, `needs` (up to 8 each) and `toMerge` (the count of the merge column), next to `goals` and `leadCap` to `c-studio-factory.status`. Mission Control's Factory view writes `c-studio-mc.watching` every 5 s; while it is under 12 s old the engine leads and reads Kanzo with the factory off, without starting anything.
  - Roles: `worker` (writes code, on todo tasks), `reviewer` (on review tasks: `git diff <base>...HEAD`, tests; approves with `escalated` + tag `merge`, or back to todo with `Review: changes requested`), `lead` (on `goal` tasks: plans `g<id>` tasks, ≤ 15, keeps a Plan comment). Reviewers and leads never edit or merge (Copilot without `write`, Claude in `default` mode). Planner order: reviews, then workers, then leads (at most `min(2, cap − 1)`, new goals only when nothing is ready). A 3rd send-back escalates the task to you.
  - Tags: `goal`, `g<id>`, `ask` (worker question), `lead` (escalated by the lead), `reviewing`, `merge` (approved), `finished` (goal done). A worker starting a task drops the last round's `ask`, `lead`, `factory`, `reviewing` and `merge`. Kanzo's `update_task` replaces every tag, so the prompts say to pass the current ones, and the planner puts `goal` back on a finished goal that lost it.
  - Leads listen: the engine diffs the board each tick and writes wake-ups (approved, merged, sent back with your comment, asks, answered by you, all tasks merged) to `c-studio-factory.inbox` per goal, then types them into the idle lead's terminal with `hc send`. `c-studio-factory.counts` keeps the review rounds per task.
  - Requests: Mission Control appends `{id, kind: goal|merge|sendback, …}` to `c-studio-factory.requests`. The leading engine handles them and writes `c-studio-factory.results[id]` `{ok, error}`. Merge (`merge.js`, in the space folder): `git merge --no-ff --no-edit factory/<project>-<id>` (on failure `git merge --abort`), then `git worktree remove --force` and `git branch -D`, then the task goes to done.
  - Mission Control: header round buttons at the top left, as in the tab bar (38 px, 4 gap, left padding 96 under the macOS traffic lights, else 16; header `pt` 0 so they sit at the tab bar's y): layers = back to the space, grid = Agents, kanban = Factory (only once a factory project is set; space color when the factory is on, dot as in the tab bar); the current view is tinted like an active tab. Helpers are in `ctas.js`, a copy of the tab bar's `factory-button.js` (mods can't import across folders; shared key `c-studio-mc.view`, `f`, commands `c-studio-mc.agents` / `c-studio-mc.factory`; the tab bar's Factory button opens the Factory view); worker cards carry their task's `#id`.
  - Factory view: a goals row (one pill per goal with done/total; click → its task), cards → their task in the real Tasks view beside the board (below `PANEL_MIN_WIDTH` 1280 px of window a click opens the session, or Kanzo). The handoff: Mission Control opens `c-studio-tasks` as a frameless overlay window (`openOverlay kind: "window", frame: "none", props.host: "mc"`) over its own right side at `panelRect(width, height)` (`c-studio-mc/factory.js`: 368 px wide, 68 px from the top, 12 px from the right and bottom, so it lines up with Mission Control's panel), and keeps its id in the shared key `c-studio-mc.taskWindow` so a reloaded copy closes a left-over window. The layout has no task block: Mission Control never resizes, so its × stays put. The board makes room with a spacer whose width eases from 0 to `PANEL_WIDTH` 380 (240 ms ease-out in; on close it waits for the panel to fade, then eases back in 180 ms). A click sets the shared key `c-studio-tasks.focus` to `{project, id, at}` (the factory project). Tasks (every copy, an 80 ms timer) acts on an `at` newer than the last it saw and under 10 s old (`focusNews` in `c-studio-tasks/focus.js`): it switches to that project (without saving it as the tab's choice) and opens the task. In Mission Control its glass panel fades in and slides 16 px (240 ms ease-out) at once, together with the board easing aside, and shows a loading skeleton shaped like the task (#id · project line, title bar, status and Human / Agents pills, description lines, two comment blocks; fills of the foreground at 7 % opacity, breathing 0.6 ↔ 1 over 1.8 s); there is no "Loading…" text anywhere (the list loads with five skeleton rows). Each part (head, controls, body: `sections()` in `c-studio-tasks/skeleton.js`) swaps on its own when its data arrives: the content fades in over the skeleton, which fades out (150 ms ease-out, `part()`/`settle()` in `main.js`), in the same place so nothing jumps. Loaded details go into the shared key `c-studio-tasks.details` (`{items: {"project#id": detail}, statuses, projects}`, the 24 most recent), so reopening a task, a goal child seen before, or the copy a resize opens shows the content directly without a skeleton (Kanzo still refreshes it behind). A resize copy still waits for its detail (at most 900 ms) before showing. Overlay windows can't be moved or resized (no API), so a window resize swaps the panel (`realign`): at once, then at most every 120 ms while dragging and once more when it stops, Mission Control opens a new copy at the new `panelRect` with `props.replaces` = the old window ids. Every Mission Control copy keeps its task, goal trail, draft and loaded detail in the shared key `c-studio-tasks.mcState` (`saveMc`); the new copy restores them, shows at once without a fade and closes the old windows. Scroll goes back to the top (gpui has no scroll-to-offset). Closing (the same card again, Esc, Agents, leaving, or Tasks' × or Esc, which only clear the key; there the task has no ‹, Settings' ‹ returns to it) sets the key to null; Tasks fades out (180 ms) and Mission Control closes the window after 180 ms (`overlay.close` with its id). Hosted in Mission Control, Tasks paints a 16 px-radius glass panel (`level()`, twin of Mission Control's) and stops presses so the window doesn't drag. Chat / New session show only for tasks the factory doesn't run outside Mission Control (`manualActions(host, session)` in `focus.js`): never in Mission Control, nor when the task has a live factory session. Footer controls (both hosts) are one family: 30 px high, 8 px radius, quiet fill, 13 px icon + 12 px medium label; the send button (30 × 30) is the only filled one, and only when the reply has text. When `c-studio-factory.sessions` has a live session on the task (`factorySession`: worker or reviewer first, else the goal's lead), a single row control shows a spinner, "<Role> at work" and "Open session ›"; clicking it sets `c-studio-mc.go` `{terminal, at}` and Mission Control goes there as a card click does (outside Mission Control, Tasks selects the space and tab itself). Review cards have Changes (the agent's tab, or `tab.new` in the worktree), Merge and Send back…; Needs you cards are labelled from the lead / from the factory. The board runs Needs you → Queue → Working → Review → Done. Done lists the project's Kanzo tasks with status done and `updated_at` within the last 24 h, newest first, at most 8, goals left out (`doneOf` in `engine.js`); its cards say "closed 3h ago". Done is the first column to go when the board gets too narrow for five columns of 250 px, the width of a Review card's buttons (`showDone` in `c-studio-mc/factory.js`: below about 1380 px, or 1760 px while the Tasks panel takes room); the Review buttons wrap if still short. Done never pops: it stays in the tree in a clipped wrapper (`#mc-done-fold`) whose width (`doneWidth`) and opacity ease with the board (240 ms in, 180 ms out). The transitions are always declared (1 ms outside an ease): removing one mid-animation freezes the value. A goal running a lead shows a spinner and an accent border on its pill; the lead is always first in Working with a LEAD badge, an accent bar and "<goal> · done/total · listening"; every card of a goal's task (tag `g<id>`, carried as `g` on the board cards) has a chip with the goal title that selects the goal. A button next to the on/off toggle opens the Kanzo board. Kanzo links (here and in Tasks) go through `open-tab.js` (twin in `c-studio-mc` and `c-studio-tasks`): with a scriptable default browser (Chromium family or Safari, read from LaunchServices) an AppleScript points the first tab already on the same origin at the new URL; else `open`. The accent is the factory project's space color (`space.colors`, else the theme's). ⌘N (`c-studio-mc.new-goal`, `keys.json` layout `c-studio-mc`) opens the New goal sheet.
- **Status bar:** clicking the branch copies it; ↑ pushes, ↓ runs `git pull --ff-only`.
- **Update notice:** `install.sh` writes `c-studio.json` (`version`, and `source` when installed from a git clone). Every 6 hours `c-studio-status` reads the `v*` tags of that clone (`git fetch --tags`), else GitHub's tags API, and shows ● C-Studio x.y.z when one is newer. The pill opens `c-studio-update`: the CHANGELOG sections since the installed version; Update runs `git pull --ff-only` and `install.sh` (without a clone it opens the release page); Later skips that version.
- **⌘-click links (`c-studio-links`):** a code file opens in VS Code at the clicked line (`vscode://file/<path>:<line>:<col>`; from Herdr's `link.line`/`link.column`, so `src/app.ts:42:7`; Herdr skips bare filenames like `app.ts:42` and strips `(42,7)`, which then opens at the top); images and PDFs open in Quick Look (`qlmanage -p`, in the background). Remote terminals, URLs and other files pass to Herdr.
- **Pane resize:** ⌘⇧ + arrows run `pane.resize {direction}` (40 px a press). Not ⌃⌘: macOS swallows it before Herdr sees it.
- **Toasts (`c-studio-toast`):** only errors and warnings are shown, in the palette style. Herdr sizes only its own `toast` to fit, so this one stays 340×72: the body wraps and scrolls (title `flex_none` so it never shrinks away) and its tooltip holds the full text; with a Go button when there is a target.

## Built from

- **Layout `layouts/c-studio.json`:**
  - A `column` root with `titlebar: "none"`, `toast: "c-studio-toast"`, `link_handlers: ["c-studio-links"]` and themes light/dark.
  - Blocks: `tabs`, then `work-body`, then `status`.
  - `work-body` is a resizable `row`:
    - `sidebar` column (hidden while folded) holding `dock-docked`, which runs `c-studio-dock` with `props: {docked: true}`;
    - `main` block with `tab: "active"` and a `pane` style plus a header mod;
    - hidden `panel` column with a `panel-body` stack of `files` / `changes`.
  - A floating `dock` copy that draws nothing and only handles ⌘B: Herdr paints a floating block's frame with the solid theme background, so it can't be glass.
  - Glass: root `window_blur: true`, transparent `colors.background`, and `canvas` at 55% (dark) or 70% (light, cream `#e8e6dc`). Spaces, the main terminal block, Files/Changes and the Mission Control panel use `studio-glass` (dark: canvas RGB, alpha `5a`, for 90% measured frame opacity; light: parchment `#f5f4ed` at 93%). The light theme is "parchment" (Claude-style: background `#f5f4ed`, foreground `#0f0f0e`, cursor `#c96442`): light glass goes grey over a dark desktop at low alpha, so the panels stay nearly opaque and only the frame around them is see-through; its secondary text is darker (`muted #4f4d47`, `dim #83817a`, ANSI 7/8 `#73726c`/`#55554f`). Leave the pane background unset and `terminal_opacity: 0`. Tabs and round header buttons stay at 60% glass, 65% on hover or mixed 30% with the space color when selected.
- **Look options (root `options` in `c-studio.json`, Settings › Look):** Density `airy`/`compact` (compact: body padding and gap 6, main and pane radius 10, panel radius 12); Transparency `high`/`medium`/`low`/`off` (default `medium`; sets root, main and panel backgrounds to `canvas`/`studio-glass`, `canvas-medium`/`glass-medium`, `canvas-low`/`glass-low` or `chrome`/`surface`; the docked spaces dock and Mission Control read the same choice, Mission Control through `settings().layouts["c-studio"]` since its own layout has no options, and paint its `canvas` itself on a transparent root); Focus border `accent`/`subtle` (subtle: `muted`); Status bar switch (off hides `status`); Tasks switch (`tasks`, on; off hides the `tasks` block, `c-studio-tabs` drops the T pill and ⇧⌘T and closes the panel if it shows Tasks, and `c-studio-tasks` stops polling). Each is a `set` patch by node id; choices are saved in settings.json under `layouts.c-studio`. Root `title` and `preview` (`layouts/c-studio.svg`, `layouts/c-studio-mc.svg`, 144×92) name and draw both layouts in Settings. Theme levels: dark canvas `#1f1e1d` at `8c`/`b3`/`d9` and glass at `5a`/`80`/`a6`; light canvas `#e8e6dc` at `99`/`b3`/`d0` and glass `#f5f4ed` at `ee`/`f6`/`fb` (high/medium/low). Dock badge switch (`dock_badge`, off): `c-studio-status` reads it from `layoutOptions()` or `settings().layouts["c-studio"]`.
- **Layout `layouts/c-studio-mc.json`:** the root look of `c-studio.json` (theme, fonts, `titlebar: "none"`, `window_blur`) around a row of the `c-studio-mc` block (`window_drag`) and a hidden 380 px `task` block (`c-studio-tasks`, `props.host: "mc"`), plus the 0 px `c-studio-factory` engine block. Mission Control is a layout, not an overlay: Herdr has no backdrop blur, so only an empty window lets the frosted glass show; an overlay would show the terminals through it. `layout.switch` opens it and goes back to `c-studio`; the theme picker's accent stays with `c-studio`.
  - A blocked agent's card shows its question and numbered options, read from the screen (`hc read`) by `prompt.js` (Copilot CLI and Claude Code); a click or 1–9 sends that option's keys and shows "Answer sent". Tests: `node --test` in `mods/c-studio-mc`.
- **Mods:**
  - `c-studio-dock`, `c-studio-tabs`, `c-studio-pane` (a clone of `pane`), `c-studio-status` (a clone of `workspace-status`), `c-studio-toast` (a clone of `toast`);
  - `c-studio-palette` (popup overlay, 620 wide, at top + 110), `c-studio-switch` (popup overlay, 520 wide, at top + 150), `c-studio-close` (dialog), `c-studio-menu` (popup, 200 wide), `c-studio-launch` (focusable view), `c-studio-mc` (Mission Control, a layout block: cards fade in together), `c-studio-links` (no view: `link.js` exports `handleLink`; `mod.json` `link_handlers` rules match image/PDF and code-file paths).
  - `kit.js` holds the shared helpers: panel toggling, tab names, dock pinning, move tab, pinned tabs, space colors, program icons. It is identical in dock, tabs, status, palette, close, switch, menu and factory, because imports only resolve inside a mod's folder.
- **Shipped mods used:**
  - `files`, `changes` and `worktree`;
  - `workspace-chrome` for its SVGs (spinner, layers, search, git-branch, terminal, x); the grid icon is `c-studio-tabs/mc.svg`.
- **Commands:**
  - `tab.*`: new, close, move, rename, select.
  - `space.*`: new, close, rename, select.
  - `pane.*`: split, zoom, focus, close.
  - `terminal.*`: park, keep, kill.
  - `layout.*`: show, hide, resize, select, switch.
  - `mod.open`.
  - `window.*`: minimize, maximize, close.
  - `app.*`: theme, palette, settings.
- **Shared keys:**
  - `dock.pinned`, `dock.width`, `dock.folded`, `c-studio-dock.filter`, `space.colors`;
  - `c-studio.move`, `c-studio-palette.space`, `c-studio-palette.recent`, `c-studio-palette.sort`, `c-studio-mc.space`, `c-studio.recent`, `c-studio.pinned`, `c-studio-switch`, `c-studio-launch.folders`, `new-menu.agents`;
  - `c-studio-factory` (on, space, per-space settings), `c-studio-factory.lease`, `c-studio-factory.sessions` (task, tab, terminal, start time), `c-studio-factory.status` (`on`, `running`, `cap`, `error`, `loaded`, `ready` (`{ok, why}` from `readiness`, or null until the programs are known; gates Mission Control's switch), `queue`, `working`, `merge`, `needs`, `toMerge`, `goals`, `leadCap`, `results`; read by `c-studio-tabs` and `c-studio-mc`), `c-studio-factory.counts`, `c-studio-factory.inbox`, `c-studio-factory.requests`, `c-studio-factory.results`, `c-studio-mc.view`, `c-studio-mc.watching`.
- **Programs run:**
  - `git`, read-only (`rev-parse`, `diff --shortstat`, `ls-files`, `rev-list`). The only writes are `git push` / `git pull --ff-only`, and only on a click.
  - `hc get/label/keep`, to move a tab's terminal to another space.
  - `sleep`.
  - `git worktree add` and `git rev-parse` / `symbolic-ref` (Factory only, on Start), `git merge --no-ff` / `merge --abort`, `worktree remove` and `branch -D` (Factory only, on your Merge), `hc send` to wake a lead, `herdr-app do` for tabs, and the chosen agent program (`copilot` or `claude`).
  - `open vscode://file/…` and `qlmanage -p`, only on a ⌘-click.
- **Network:** nothing is fetched, except that git push/pull reaches your remote.
- **Keys** (`keys.c-studio.json`, section `layout:c-studio`):
  - ⌘B dock; ⇧⌘A (Command-Shift-A) dock filter All / Active;
  - ⌘J next waiting agent;
  - ⌘K / ⌘P palette;
  - ⌘. Mission Control (inside it, ⌘. and Esc go back); section `layout:c-studio-mc` has ⌘N (New goal in the Factory view);
  - ⌘T new tab, ⌘W close tab;
  - ⇧⌘E files, ⇧⌘G changes, ⇧⌘T tasks;
  - ⌘⇧ + arrows resize the pane.

- **One scale for color and alpha** (keep new UI on it):
  - Glass controls: `glass(t, 0.6)` at rest, `0.65` on hover or when active; panel backgrounds use `studio-glass`. When the canvas is already more solid than that (light theme), `glass()` returns a light `popover` pill instead of nothing.
  - Over glass: hover `foreground + "14"` (8%), selected `"1a"` (10%), wells and segmented controls `"0d"` (5%), borders `"14"`, status tints `<status> + "26"` (15%), drop targets `"33"`.
  - Popovers: `popover` at `"eb"` (92%), border `foreground + "26"`.
  - Text: `foreground`, then `muted`, then `dim`; directly on the window glass (status bar) secondary text is `foreground + "c0"`, because `muted` sinks into the desktop.
  - Mission Control cards are inset (`#00000018`, the panel darkened); hover and selection lift them to `foreground + "0d"`.

- **Quiet motion:** most fades are 280 ms `ease-out`. Mission Control content fades in together over 260 ms and out over 180 ms; the glass stays still. Inside it the selection is an overlay that fades in 180 ms, the answer block animates its height over 220 ms (fixed row heights), and a card that changes group fades in over 260 ms (rendered transparent, then shown on the next 40 ms tick). On return to an open Spaces dock, only its rows fade from 85% to full opacity over 240 ms. Spinners turn once in 1.2 s.
- **Selected tab in the dock:** icon and name in the space color on a faint pill that starts at the icon; the status dot sits on the right with its time, so the left keeps a clean column of icons. Agent titles drop their " - GitHub Copilot" suffix.

## Watch out

- **Install with `./install.sh` when you can.** It copies the layout, the 14 themes and the mods, merges `keys.c-studio.json` into `keys.json`, and installs the optional Copilot CLI status hooks (`hooks/copilot/` → `~/.copilot/hooks`). If you copy only `layouts/` and `mods/`, the themes are missing: also copy `themes/c-studio-*.json` and merge the key section.
- **macOS only.**
  - The keys use ⌘, and the glyphs in the UI are hardcoded ⌘ ⌥ ⇧.
  - On Linux and Windows `cmd` becomes Ctrl, which clashes with terminal keys.
  - Tested on Herdr 0.1.19 (`bare` panels, layout options and `AgentInfo.since` need it).
- **`space.colors` is shared** with Herdr's `spaces` / `picker` mods: write it by merging, and never delete it.
- **Sizes and counts:**
  - The tray shows at most 4 tabs: 3 under 1200 px, 2 under 1000, 1 under 800 (`maxTabs` in `c-studio-tabs`).
  - The breakpoints (1500 / 1400 / 1100 px) are in `c-studio-tabs`.
  - The dock is clamped to 220–520 px.
- **Copilot status:** Copilot CLI reports needs-you only through the hooks. They fire on real permission prompts and `ask_user`, not on `permissionRequest`, which fires for every tool. Other agents rely on Herdr's own detection.
- **Deliberate choices:** the layout is `resizable: false` at the root, and the sidebar is resized only through `layout.resize` from the dock.
