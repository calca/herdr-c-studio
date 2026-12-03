# Tasks panel – design

## Intent

Use a task board (Kanzo first) to talk to coding agents without leaving Herdr: pick a task, hand it
to the agent beside you or to a new session, read and answer its comments. Keep it small; the full
board stays one click away in the browser.

## Goals

- A third right-side panel, `c-studio-tasks`, next to Files and Changes, toggled by a round **T**
  button beside F / C in the tab tray and by cmd+shift+T (same laptop behaviour: opening it folds
  the spaces dock). T is always there; the panel itself says when the provider is unreachable.
- Header: project picker, status picker, filter All / Human / Agents, ↗ open the full board,
  ⚙ provider picker.
- List of tasks (priority, ref like `duea#12`, title, comment count, human badge). A task expands to
  its description, its comments and a field to add a comment.
- **▶ chat**: send the provider's prompt for the task to the agent in the focused tab.
- **+ session**: open a new tab in the same space and folder, running the same agent as the focused
  tab (a shell if it is a shell), with the prompt.
- Live: refresh when the board changes.
- Provider unreachable: say so; for Kanzo offer **Start Kanzo**.

## Non-goals

Creating tasks, dragging cards, images, dependencies, provider settings: use ↗.

## Approaches

1. Full board inside Herdr (columns, drag, task editor) – most work, duplicates Kanzo's web UI.
2. Browser board plus small Herdr hooks (palette entries, notices) – cheap, but the board stays out.
3. **Chosen:** a simple side panel focused on talking to agents, with a link to the full board. The
   user picked it: simple, and the browser covers the rest.

## Provider adapter

`mods/c-studio-tasks/providers/<name>.js` exports `create(settings)` returning an object with:

| Method | Returns |
| --- | --- |
| `available()` | `true` if the provider answers |
| `statuses()` | status names, in order |
| `projects()` | `[{id, name}]` |
| `tasks(project, status)` | `[{id, ref, title, status, priority, human, comments}]` |
| `task(id)` | the task plus `description` and `comments: [{author, body, at}]` |
| `comment(id, text)` | adds a comment |
| `boardUrl(project?)` | URL of the full board |
| `prompt(task)` | text handed to the agent |
| `watch(onChange)` | live updates; returns a stop function |
| `start?()` | optional: start a local provider |

`providers/index.js` maps names to modules (`{ kanzo }`); `providers.json` holds each provider's
settings, e.g. `{ "kanzo": {} }`. Kanzo's URL: `url` if set (a remote or shared board), else the `port` in
`$KANZO_HOME/config.toml` (`~/kanzo` by default), else 4242; `/api/ping` must answer `kanzo`. The chosen provider is saved with
`setShared("tasks.provider")` (default: the first in `providers.json`). A new provider is a file,
a line in `index.js` and an entry in `providers.json`.

Kanzo uses its HTTP API: `/api/ping`, `/api/board` (statuses, projects, tasks),
`/api/tasks/{id}`, `/api/tasks/{id}/comments`, `/api/events` (long poll).

## Left to the builder

Exact sizes, colors and motion follow RECIPE.md and the Files/Changes panels.

## Changes after the first test (2026-12-03)

- A task opens in place of the list (‹ or Esc goes back); Settings is its own screen too.
- The task screen moves the task between statuses and switches it Human / Agents
  (`setStatus(id, status)`, `setHuman(id, human)`: `PATCH /api/tasks/{id}`).
- List rows: title, then priority dot, #id and the project (only with All projects);
  Human / Agents icon on the right. Filters are icons; status chips fill the row.
- The reply is multi-line (Enter breaks the line, ⌘↵ sends).
- The project is remembered per tab, with no automatic choice from the folder.
- Review: `hc send` presses Enter itself, so prompts go only to agents (Chat is off beside a shell; New session there opens a terminal and types nothing). A board that answers the ping but fails to load is retried like one that is down.
