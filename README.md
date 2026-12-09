<p align="center"><img src="docs/logo.svg" width="128" alt="C-Studio logo"></p>

<h1 align="center">C-Studio</h1>

<p align="center"><strong>A calm, focused studio for <a href="https://herdr.app">Herdr.app</a>.</strong></p>

A layout for your coding agents that feels at home on a Mac. Everything you don't need right now steps back; the one agent that needs you comes forward.

![C-Studio with the spaces dock pinned, dark theme](docs/dock-dark.png)

- **Quiet by default.** Warm light and dark themes, soft edges, short fades instead of motion, no noise. Notifications only when something went wrong.
- **One glance, every agent.** Needs you, working or ready – in the dock, the tabs and the status bar. ⌘J takes you to the next one that needs you.
- **Fits the screen you're on.** On a big monitor the dock stays open; on the laptop it folds away; the layers button in the tab bar (or ⌘B) brings it back.
- **Mission Control.** ⌘. (or the grid button beside the layers button) shows every agent as a card on the frosted window, grouped by what it needs from you. When one asks a question, answer it right there. Its **Factory** view shows the factory's board.
- **Tasks beside the terminals.** A task board ([Kanzo](https://github.com/emanuele-em/kanzo) first) to hand work to your agents and read what they reply; switch it off in Settings if you don't need it.
- **Factory.** Start it from the Factory button in the tab bar (next to Mission Control) for one space and one Kanzo project: ready tasks get an agent each, in its own worktree and tab. You merge.
- **Nothing gets lost.** Park a running agent instead of closing it, move tabs between spaces, find anything with ⌘K.

| Tab tray and Tasks, dark | Mission Control, answering agents |
|---|---|
| ![Tab tray, dark](docs/tabs-dark.png) | ![Mission Control, dark](docs/mission-control.png) |
| **Dock pinned, light (parchment)** | **Tab tray and Tasks, light** |
| ![Dock pinned, light](docs/dock-light.png) | ![Tab tray, light](docs/tabs-light.png) |

## Contents

Spaces, terminals, Files/Changes/Tasks and the central Mission Control panel share one frosted background (90% opacity in the dark theme; in the light "parchment" theme the panels are nearly opaque and the frame around them lets the desktop through). The tab tray and its buttons keep their lighter glass. Settings › Look sets density, transparency, focus border, status bar, Tasks and the Dock badge.

- `layouts/c-studio.json` – the layout
- `layouts/c-studio-mc.json` + `mods/c-studio-mc` – Mission Control (⌘., the grid button in the tab bar, or the palette): a layout of its own, so the dock and terminals step aside and the window glass shows; every agent as a card (icon, title, repo · branch, space, a bar in its status color), newest first, in sections needs you / working / ready / idle (click the idle header or press i to fold them), in a dark panel like the dock; drag the window by the header; the three round buttons at the top left (space, Agents, Factory; the same as in the tab bar, the current view lit) pick the view, or f; filter by space with the pills at the top of the Agents panel or Tab, arrows + ↩ or a click go to the agent, a waiting agent's question and options show on its card (click one or press 1–9 to answer), Esc, ⌘., the space button or × go back (it fades out quietly)
- `mods/c-studio-dock` – spaces dock with all tabs (pin or fold with ⌘B or the layers button in the tab bar; drag its edge to resize it (220–520 px, remembered), narrow to fold it, auto-pins when the window is ≥1500 px, folds below 1400 px; click the active space to collapse its tabs (a collapsed space shows how many agents are working or ready); the **All | Active** switch in its header (or Command-Shift-A, ⇧⌘A, or the palette) hides idle sessions, keeping every space and the tab you are on; spaces in their colors (right-click a space to pick one or rename it), program icons in one color, drag to reorder tabs (a light copy of the tab follows the pointer and a slot opens where it will land) or drop one anywhere on another space to move it (an empty slot opens at its end), × on hover)
- `mods/c-studio-tabs` – tab bar with agent session titles; active tab as a soft pill in the space color, status dot first; centered in one rounded tray with at most 4 tabs, fewer as the window narrows (3 under 1200 px, 2 under 1000, 1 under 800; the active one shown until you move the window; the tray never slides over the buttons beside it), ‹ › arrows in the tray when tabs are hidden on that side (one step per click, the active tab stays; they turn red and pulse when a hidden tab needs you), round ⌄ (only when tabs are hidden; lists all of them) and + buttons beside it, round F / C / T panel toggles on the right; ⌘J jumps to the next agent that needs you, in any space
- Panes you are not in fade a little (`veil` on the pane frame), so the one you work in stands out
- `mods/c-studio-pane` – terminal pane header: the pane's name if you gave it one (else the program and the agent's session title), repo-relative folder and git branch; buttons fade in on hover; a maximized pane shows "+N hidden" (click to restore), and its tab gets a badge
- `mods/c-studio-status` – status bar; starts with machine › space › session (Mac or the remote machine; click to show or hide the dock); click needs you / working / ready / idle to cycle agents, click the branch to copy it; ↑ahead ↓behind pushes or fast-forward pulls; a ● C-Studio x.y.z pill when a newer release is tagged; optional Dock badge with the agents that need you
- `mods/c-studio-update` – what's new in that release (from CHANGELOG.md); Update pulls the clone you installed from and reruns `install.sh`, Later hides it until the next release
- `mods/c-studio-switch` – ⌃Tab switcher, like ⌘Tab for apps: hold ⌃ and press Tab (⇧Tab goes back) to walk your recent tabs across all spaces, release ⌃ to go there; a quick ⌃Tab flips to the previous tab, Esc cancels
- `mods/c-studio-palette` – Spotlight-style ⌘K / ⌘P search for tabs, spaces, agents and actions: fuzzy ("cc" → Claude Code), recent first, tabs sorted by Status, Recent or A–Z (tab switches), ⌘R renames and ⌘⌫ closes the selected tab, "Move tab to …" moves the focused tab to another space (processes keep running), "Copy last answer" copies the focused agent's last reply; parked terminals are listed too (↵ resumes one as a tab, ⌘⌫ ends it)
- Tasks panel (`mods/c-studio-tasks`): **T** or ⇧⌘T shows a task board ([Kanzo](https://github.com/emanuele-em/kanzo) first) beside the terminals; pick a project per tab, filter Human / Agents and status, open a task to reply, move it, or hand it to the agent beside or a new session. Kanzo is optional: without it the panel offers to start it; switch the panel off in Settings › Look › Tasks
- Files / Changes side panel (Herdr's `files` and `changes` mods): F / C in the tab bar, ⇧⌘E / ⇧⌘G, or click +N −M in the status bar; remembered per space, folds under 1100 px; on a narrow window opening it folds the spaces dock, which comes back when the panel closes
- `mods/c-studio-close` – × / ⌘W on a tab running more than a shell asks: Park (keep it running in the background), Close, or Cancel; on a pinned tab it asks before closing
- `mods/c-studio-menu` – right-click on a tab (tab bar or dock): Rename, Pin / Unpin, New tab, Close
- Pinned tabs: ⌃⌘P, the tab menu or the palette pins a tab; it moves to the front of its space, shows as just its icon in the tab bar and with a pin in the dock, palette and switcher
- Spaces stay open: when a space's last tab is closed, parked or moved, a "New tab" launcher takes its place (it goes once a real tab opens); a space closes only with its own ×
- `mods/c-studio-launch` – new-tab launcher (⌘K → New tab…; ⌘T and + open a terminal straight away): Terminal or an installed agent, in the folder you came from, a recent folder (⌥1–5), or a new worktree
- `mods/c-studio-links` – ⌘-click in a terminal: a code file opens in VS Code at the clicked line (`app.ts:42:7`), an image or PDF in Quick Look; remote terminals and everything else keep Herdr's handling
- Pane resize from the keyboard: ⌘⇧ + arrows; previous / next tab with ⌃⌘←/→ and space with ⌃⌘↑/↓ (no [ ] keys, so they work on any keyboard layout)
- `mods/c-studio-toast` – quiet notifications: only errors and warnings show (agent status lives in the dots), in the palette style (long messages wrap and scroll; hover for the full text), with a Go button when they lead somewhere
- `themes/c-studio-{dark,light}.json` – warm palettes used by the layout; `c-studio-{dark,light}-<color>.json` are accent variants that c-studio-status switches to so the focus border follows the space color
- `hooks/copilot/herdr-status.{sh,json}` – Copilot CLI hooks that report the agent status to Herdr (OSC 7501): working, done, and needs you only for a real permission prompt or a question to you (not `permissionRequest`, which fires for every tool); installed in `~/.copilot/hooks`, new Copilot sessions pick them up
- `keys.c-studio.json` – `layout:c-studio` key bindings, merged into `keys.json`
- `RECIPE.md` – the brief another agent can rebuild C-Studio from (herdr.dev gallery format), including the shared color, transparency and motion scale

## Factory

**Factory settings…** in the ⌘K palette (or the gear in Mission Control's Factory view) opens its settings: pick the space, the Kanzo project, the program (`copilot` or `claude`, one per space), the cap (3 by default) and, optionally, a model. The one on/off switch is in Mission Control's Factory header; it turns on only once those settings are ready (until then it is dimmed and its tooltip says what is missing). Turning it on gives every ready task (todo, not for a human, nothing it waits on) an agent, highest priority first, up to the cap. Each agent gets a git worktree on `factory/<project>-<id>` and a tab of its own, and moves its task to review when done. Turning it off while agents work asks first, in a small popover under the switch: **Let them finish** (the default, Enter) starts nothing new and lets the running agents finish; **Stop now** closes their tabs. Esc or a click outside keeps it on. Nothing reaches main without your **Merge**.

Mission Control's **Factory** view (f, or the Factory button in the tab bar or in Mission Control's header) is its mission control: the project, how many agents run out of the cap, a switch and a gear for the settings, and a board of five columns: **Needs you** (escalated tasks and the ones for a person), **Queue** (ready tasks, next first), **Working** (one card per agent; click it to go there), **Review** (approved work waiting for your Merge) and **Done** (tasks closed in the last 24 hours, newest first, up to 8; it is the first column to hide when the window is too narrow). The same words, order, colors and marks are used in the dock, the tab bar and the status bar: Needs you (pulsing dot), Working (spinner), Ready (solid dot: an agent that finished its turn) and Idle. The board is live even while the factory is off.

Above the board, a row of **goals** shows each one as a pill with its progress (tasks done out of total). Click a pill, or any card, to open its task in the same **Tasks** view as the space's Tasks panel, which eases in on the right as the board slides aside: status, Human / Agents, description, comments, a reply box, the board button and, while the factory is at work on it, **Open session** (the factory runs these tasks, so there is no New session here). Click the card again, press Esc or the panel's × to close it. In a narrow window a click goes straight to the agent's session, or to Kanzo if there is none. Cards in **Review** have a **Changes** button that opens a tab in the task's worktree (or goes to its agent). Cards in **Needs you** say whether they come **from the lead** or **from the factory**. Next to the on/off switch, a button opens the project's Kanzo board. The view takes the color of the factory project's space, and ⌘N starts a **New goal**.

What agents may do: run shell commands, write files, and use the Kanzo tools. What they may not (denied for both programs): `git push`, `git merge`, `git rebase`, `git checkout`, `git switch`, `git worktree`, `git branch -D` and `rm -rf`. Their prompt also says to work only in their worktree and never to touch main.

Hand-offs to you: if a working agent has been idle for 2 minutes, blocked on a prompt for 10 minutes, or has stopped, its task moves to review with a comment saying why. A new agent gets 60 seconds to start before that is checked.

**Review and merge gate.** When a worker moves its task to review, a reviewer agent reads the diff and runs the tests. If it asks for changes, the task goes back to todo with its comment (after 3 rounds it comes to you instead). If it approves, the task shows in **Review** in the Factory view with its changes and summary. **Merge** merges the branch into main (`--no-ff`), removes the worktree and the branch, and marks the task done. If the branch conflicts with main, the merge is aborted (main untouched) and the task moves to **Needs you** with a comment to resolve the conflict on its branch; when done, clear Escalated so a reviewer re-checks it and it returns to Review, or move it to todo to hand it to a worker. If the merge itself fails, main is left as it was, the error shows on the card, and you can try **Merge** again after 30 seconds. If git can't abort cleanly, the card says the main checkout is mid-merge. If the cleanup or the Kanzo update fail after the merge, main already has it: a short note shows (cleanup), or the card asks you to click **Merge** again (Kanzo), which finishes the job. Cleanup never forces: a dirty worktree or an unmerged branch stays and is reported. **Send back…** returns the task to todo with your comment.

**Goals.** **New goal** (⌘N in the Factory view) asks for a title and a description. A lead agent plans the goal into Kanzo tasks tagged `g<id>` (at most 15), keeps a **Plan** comment on the goal up to date, then waits. The factory wakes it in its tab when a task is approved, merged or sent back, or asks a question. It answers technical questions itself and passes the rest to you under **Needs you**. A worker's question on a task outside a goal comes straight to you. When every task is merged, the lead writes a summary, the goal shows as finished in Needs you, and the lead's tab closes. Leads use at most min(2, cap − 1) of the cap's slots, so a cap of 1 starts no goals, and a new goal waits until no ready task is left. Each role (worker, reviewer, lead) can have its own model.

## Requirements

- macOS and [Herdr.app](https://herdr.app) 0.1.19 or later (the key bindings use ⌘)
- Herdr's built-in `files`, `changes` and `workspace-chrome` mods (shipped with the app; the side panel and some icons come from them)
- `python3` for `install.sh` (merges the key bindings)
- Optional: [Visual Studio Code](https://code.visualstudio.com) for ⌘-click on code files
- Optional: [GitHub Copilot CLI](https://github.com/github/copilot-cli) for the status hooks; other agents rely on Herdr's own status detection

## Install

```bash
./install.sh
herdr-app do layout.switch '{"name":"c-studio"}'
```

To install a specific version, check out its tag first (`git checkout v0.2.1`); see [CHANGELOG.md](CHANGELOG.md) for what changed.

## Uninstall

```bash
./uninstall.sh
```

Switches back to Herdr's `main` layout and removes the C-Studio layout, themes, mods, `layout:c-studio` key bindings (`keys.json` is backed up first) and the Copilot status hooks. Quit Herdr first to also clear the state it remembers (dock width, folded spaces, recent folders).

## Update the repo after tweaking the layout

```bash
./sync.sh   # copies the files from ~/.config/herdr-app, shows git status
```

`kit.js` (panel toggling, tab names, dock pinning) is shared code. Herdr only resolves imports inside a mod's folder, so each mod that uses it keeps an identical copy: edit one, copy it to the others, and `sync.sh` stops if they differ.

Shipped Herdr layouts and mods are overwritten on app start; this repo only holds the custom ones.
