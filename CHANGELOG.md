# Changelog

All notable changes to C-Studio. Versions follow [Semantic Versioning](https://semver.org).

## [Unreleased]

- `VERSION` now matches the latest release (it was still 0.1.0), so an up-to-date install no longer offers C-Studio 0.2.1 as an update. The status bar also checks again as soon as the installed version changes, instead of keeping the last result for up to 30 minutes.
- Dock: dragging a session to another space works again. Drop it anywhere on that space, on its name or over its sessions; before, a drop over the sessions was swallowed and nothing moved. The moved session now reliably opens in its new space. While you drag over the space, an empty slot opens at its end where the session will land (the same one you see when reordering), in place of the old "Sposta qui" pill.
- Factory: one place to start and stop it. The on/off switch lives only in Mission Control's Factory header and now respects the same readiness check as the settings (dimmed, with the reason as its tooltip, until a space, project and installed program are set); the engine publishes it as `ready: {ok, why}` in `c-studio-factory.status`. Turning it off while agents work asks in a small popover under the switch: **Let them finish** (default, Enter) or **Stop now** (closes their tabs); Esc or a click outside cancels. The separate Stop now… buttons are gone. The settings dialog is settings only, and the palette entry is now **Factory settings…**.
- Dock: a small **All | Active** switch in the SPACES header. Active hides idle sessions (and those with no status) so the ones that need you, are working or are ready stand out; every space keeps its place (a space with nothing active shows just its name), and the tab you are on stays visible even if idle. Rows fold softly. Toggle it with Command-Shift-A (⇧⌘A, `c-studio-dock.filter`) or the palette ("Sessions: show active only" / "Sessions: show all"); the choice is remembered.
- Mission Control remembers whether the Idle section is open or folded (shared key `c-studio-mc.idleOpen`).
- Dock: the SPACES header no longer repeats the needs-you count; the status bar already shows it.
- Factory: clicking a card or a goal opens its task in the real Tasks view beside the board (status, Human / Agents, comments, reply, Chat / New session), in place of Mission Control's own detail panel. While the factory works on the task, an **Open session** button takes you to its agent. Click the card again, press Esc or × to close it. Chat is hidden there; New session stays.
- Factory: the task panel now eases in (fade and a short slide) while the board slides aside, and fades out before the board widens again. Mission Control no longer shrinks for it, so its × stays in place.
- Tasks: the footer buttons are redesigned as one calm family of controls. The factory session is a single "Lead at work · Open session ›" row, the send button fills only when there's text, and Chat / New session are quiet side-by-side buttons.
- Factory: opening or closing the task panel no longer makes the Done column pop: it folds and unfolds softly (width and fade) with the board. Resizing the window keeps the panel open and lines it up again without a fade, keeping the task, the goal trail and the reply draft.
- Tasks: New session (and Chat) are gone from Mission Control's panel and from any task the factory is running; those show only the "Lead at work · Open session ›" row. Normal tasks in a space's Tasks panel keep Chat / New session.
- Factory: the task panel opens at once, with a calm skeleton of the task that fades into the content part by part as Kanzo answers (no "Loading…"). Tasks already seen open straight away. The same goes for a goal's tasks and the Tasks list.
- Tasks: a goal lists its tasks (n/m done), each with the Factory board's mark, #id and state; click one to open it, ‹ returns to the goal.
- Mission Control's button and ⌘. (now `c-studio-tabs.mc`) always open the Agents view; the Factory button opens Factory. A space's avatar shows a small dot again (working breathes), the spinner stays in the tab rows. An empty Factory column shows a still dot instead of a spinner or pulse.
- Tab bar overflow: when tabs don't fit, ‹ and › arrows appear in the tray on the side with hidden tabs and slide the visible window one tab at a time without changing the active tab (they turn red and pulse if a hidden tab needs you). ⌄ now shows no number and only appears when something is hidden.
- One vocabulary for states everywhere: Needs you → Working → Ready (a session that finished its turn; was "Done") → Idle in the dock, tab bar, switcher, status bar and Mission Control; the Factory board is Needs you → Queue → Working → Review (was "To merge") → Done (new: tasks closed in the last 24 h, up to 8; hides first in a narrow window). Same theme color and mark per state: pulsing dot, spinner, solid dot. The status bar counts "ready" apart from "idle".
- Factory: the lead stands out — its goal pill spins while it runs, its card sits first in Working with a LEAD badge and the goal's progress, and every task card carries a chip with its goal.
- Opening Kanzo (Mission Control, Tasks) reuses a browser tab already on Kanzo instead of opening a new one (Chrome, Edge, Brave, Arc, Vivaldi, Safari; others open a new tab as before). The first time, macOS asks to let Herdr control the browser.

- Mission Control: the Agents | Factory switch is replaced by the tab bar's three round buttons at the top left, in the same place (back to the space, Agents, Factory with its dot and color); the current view is lit. The "Mission Control" title is gone; × stays.
- Tab bar: a Factory button next to Mission Control (once a factory project is set) opens Mission Control on the Factory view. Its icon takes the project space's color while the factory is on and is grey when off; a dot shows when something is in Review or needs you (red on an error). The Factory item leaves the status bar.
- `mods/c-studio-factory` – Factory engine: Start / Stop from Mission Control, for one space and one Kanzo project. Ready tasks get an agent each (Copilot CLI or Claude Code, one program per space, up to a cap of 3), in its own git worktree and tab. Agents can't push, merge, rebase, switch branches or remove files recursively; you merge. A task whose agent has been idle for 2 minutes, blocked for 10 or has stopped moves to review with a comment.
- Mission Control has two views, Agents and Factory (pill on the right, or f). Factory is the factory's board: Needs you, Queue, Working, Review, Done, with its switch and settings; it stays live while the factory is off. The space filters move inside the Agents panel; worker cards show their task's #id.
- The Factory settings look like System Settings: grouped rows, pop-up menus, a segmented program choice and a stepper for the cap.
- Review and merge gate: a reviewer agent checks each finished task and either sends it back with its comments or puts it in **Review**. There you see its changes and summary and press **Merge** (merges into main, removes the worktree and the branch, marks the task done) or **Send back…** with a comment. A merge that conflicts with main is aborted and the task moves to Needs you with a comment to resolve it; then clear Escalated (a reviewer re-checks it) or move it to todo. If the merge itself fails, main is left as it was (you can retry after 30 seconds); if git can't abort cleanly, the card says the main checkout is mid-merge; if the cleanup or the Kanzo update fail after merging, main already has the merge and clicking Merge again finishes. A merge with a cleanup note shows it briefly in the Factory header.
- Goals: **New goal** (⌘N in the Factory view) starts a lead agent that splits the goal into tasks, keeps a Plan comment, and is woken when its tasks are approved, merged, sent back or have a question. It answers technical questions and passes the rest to you. A finished goal shows in Needs you with the lead's summary.
- Per-role models (worker, reviewer, lead) in the Factory settings.

## [0.2.1] – 2026-12-04

### Fixed

- Mission Control reads Claude's questions (AskUserQuestion), whose last option sits below a rule, so you can answer them from the card.
- Mission Control cards of different heights line up at the top.
- README screenshots refreshed: Tasks panel, answering agents in Mission Control, parchment light theme.

## [0.2.0] – 2026-12-04

- `mods/c-studio-tasks` – Tasks panel beside Files / Changes (**T** in the tab bar, ⇧⌘T): a task board ([Kanzo](https://github.com/emanuele-em/kanzo) first) to hand tasks to agents and answer them. Pick a project (remembered per tab), filter All / Human / Agents and a status; open a task to read it and its comments, reply (⌘↵ sends), move it to another status, switch it between Human and Agents, send it to the agent beside (**Chat**) or start a **New session** with the same agent. ↗ opens the full board; Settings picks the provider. Providers are adapters (`providers/<name>.js`), so other boards, local or remote, can be added
- Easier to see where you are: the pane header shows the agent's session title beside the program; the active tab has a stronger space-color tint, a thin border and a colored icon; the status bar starts with machine › space › session (Mac or the remote machine; click it to show or hide the spaces dock, like ⌘B)
- Light theme, "parchment": warm Claude-style cream panels with near-black text and a terracotta cursor, on a see-through frame that lets the desktop show more; darker secondary text and terminal greys
- Answer agents from Mission Control: a waiting agent's question and options show on its card; click an option or press 1–9 to send it
- Mission Control moves smoothly: the selection fades, the answer block opens and closes, and cards fade in when they change group
- "Copy last answer" in the palette (⌘K) copies the focused agent's last reply (Copilot CLI and Claude Code) without the tool output
- In the spaces dock a pinned tab's pin lines up on the right when there's no time beside it
- Settings › Look › Tasks (on by default) switches the Tasks panel off: no T button, ⇧⌘T does nothing and the board isn't polled
- Settings › Look › Dock badge (off by default) shows on the Dock icon how many agents need you; Status bar has a description
- Needs Herdr 0.1.19. Files and Changes are now Herdr's own panels in their bare style (the C-Studio adapters are gone; install removes the old copies)
- **Chat** in Tasks pastes the prompt into the agent beside as a draft: you read it and press Enter
- Mission Control shows how long each agent has been in its state
- The accent and focus colors follow the space change through Herdr's events, without polling
- Settings › Look has C-Studio options: Density (airy / compact), Transparency (high / medium / low / off; medium by default, less see-through than before), Focus border (accent / subtle) and Status bar (on / off). The spaces dock and Mission Control follow the transparency too
- C-Studio and its Mission Control have their own name and picture in Settings › Look
- Coming back from Mission Control keeps the spaces dock as you left it (folded, pinned, or folded for the panel)

## [0.1.0] – 2026-11-27

First public release.

- **Spaces dock** – pinned or folded away (⌘B or the layers button in the tab bar), pins itself on wide screens and folds on the laptop; drag its edge to resize; spaces in their own colors; collapsed spaces show how many agents are working or done; drag tabs to reorder them or move them to another space (a light copy follows the pointer). A long list scrolls while the header and New space stay put.
- **Tab tray** – centered, rounded tray with up to 4 tabs (fewer on a narrow window), agent session titles and status dots; a ⌄ pill shows how many are hidden and lists them; round F / C toggles for the Files and Changes panels; on the laptop opening one folds the spaces dock until it closes.
- **Agent status** – working, done and needs you in the dock, the tabs and the status bar; ⌘J jumps to the next agent that needs you.
- **⌘-click links** – code files open in VS Code at the clicked line, images and PDFs in Quick Look.
- **Pane resize** – ⌘⇧ + arrows.
- **Pinned tabs** – ⌃⌘P or right-click → Pin keeps a tab first in its space, as an icon in the tab bar, and asks before closing it.
- **Arrow navigation** – ⌃⌘←/→ for the previous / next tab, ⌃⌘↑/↓ for the previous / next space; no [ ] keys, so they work on Italian and other layouts.
- **Focus veil** – panes you are not in fade a little.
- **⌃Tab switcher** – hold ⌃ and press Tab to walk your recent tabs across all spaces, release to go there; a quick ⌃Tab flips back.
- **Mission Control** – ⌘. or the grid button: every agent as a card on the frosted window (repo · branch, a bar in its status color), grouped by needs you / working / done / idle, filtered by space; click or ↩ to go there.
- **Palette** – Spotlight-style ⌘K / ⌘P search for tabs, spaces, agents and actions; rename, close, move tabs between spaces, resume parked terminals; sort tabs by status, recent use or name.
- **Launcher** – new tab with a terminal or an installed agent, in a recent folder (⌥1–5) or a new worktree.
- **Close dialog** – park a running agent instead of closing it.
- **Update notice** – the status bar tells you when a new C-Studio release is out; one click shows what's new and installs it.
- **Pane header and status bar** – folder, branch, ahead/behind with push and pull, quiet notifications.
- **Glass window** – Spaces, terminals, Files/Changes and the Mission Control panel share 90% opacity. Files/Changes have the same borderless corners as Spaces; the terminal header has no divider and its controls brighten on hover.
- **Themes** – warm light and dark palettes (the light one with a more solid glass, so it stays cream over a dark desktop); the focus border follows the space color.
- **Copilot CLI hooks** – report needs you only for a real permission prompt or a question to you.
- `install.sh` and `uninstall.sh`.
