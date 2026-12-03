# Tasks Panel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A right-side Tasks panel in C-Studio that lists a task board's tasks (Kanzo first) and hands them to agents.

**Architecture:** A new mod `c-studio-tasks` in the existing right `panel-body` stack, toggled by a T button in `c-studio-tabs`. The mod talks to a provider object built by `providers/<name>.js`; Kanzo's provider uses Kanzo's HTTP API with `fetch`. Pure logic (provider, agent-command mapping) lives in plain ES modules tested with `node --test`; the GPUI view is checked with `herdr-app check` and by eye.

**Tech Stack:** Herdr 0.1.18 mods (JavaScript, `herdr` and `gpui-kit` imports), Node's built-in test runner, Kanzo 0.4.3 HTTP API.

**Spec:** `docs/superpowers/specs/2026-12-02-tasks-panel-design.md`

## Global Constraints

- Edit live files in `~/.config/herdr-app/`; copy to the repo only with `./sync.sh` (it fails if any `kit.js` copy differs).
- Every C-Studio mod that needs `kit.js` holds an identical copy; the new mod copies `mods/c-studio-tabs/kit.js` unchanged.
- Validate every mod change with `herdr-app check mods/c-studio-tasks` and `herdr-app status` → `errors: []`.
- UI copy in English; shortcuts in docs written as cmd / shift words like the existing README.
- Kanzo URL: `settings.url` from `providers.json` if set; else `http://localhost:<port>` with `port` read from `$KANZO_HOME/config.toml` (default home `~/kanzo`); else port 4242. `/api/ping` must answer exactly `kanzo`. Long poll: `GET /api/events?since=<last>&wait=25`.
- Kanzo task ref: `<project slug>#<id>` (e.g. `duea#12`).
- Kanzo prompt text: `Take kanzo task <ref> and work on it.`
- Shared key for the chosen provider: `tasks.provider`.
- Commits as calca, with the `Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>` trailer; push only after the user's OK.

## Review Focus

- Kanzo is off when Herdr starts and turned on later: the panel leaves the "not reachable" state by itself (retry every 10 s while unavailable) – test in Task 1 (`available` false on fetch error), checked by eye in Task 2.
- `tasks.provider` names a provider no longer in `providers.json`: fall back to the first entry – test in Task 1 (`pickProvider`).
- The focused tab has no agent (a shell, or no terminal at all): ▶ chat is disabled without a terminal; + session opens a shell and types the prompt – tests in Task 3.
- Sending a comment fails or is empty: nothing is sent for blank text, typed text stays in the field on error – test in Task 1 (`comment` rejects on HTTP error), checked by eye in Task 2.
- A project with no tasks for the chosen status, and long descriptions/comments: an empty-state line, wrapped text in a scrollable list – checked by eye in Task 2.

---

### Task 1: Provider adapter and Kanzo provider

**Files:**
- Create: `~/.config/herdr-app/mods/c-studio-tasks/providers/kanzo.js`
- Create: `~/.config/herdr-app/mods/c-studio-tasks/providers/index.js`
- Create: `~/.config/herdr-app/mods/c-studio-tasks/providers.json`
- Test: `~/.config/herdr-app/mods/c-studio-tasks/test/providers.test.mjs`

**Interfaces:**
- Produces:
  - `kanzo.create(settings: {url?: string}) -> Provider`
  - `Provider`: `available(): Promise<boolean>`, `statuses(): Promise<string[]>`, `projects(): Promise<{id: string, name: string}[]>`, `tasks(project: string|null, status: string|null): Promise<Task[]>`, `task(id: number): Promise<Task & {description: string, comments: {author: string, body: string, at: string}[]}>`, `comment(id: number, text: string): Promise<void>`, `boardUrl(project?: string): string`, `prompt(task: Task): string`, `watch(onChange: () => void): () => void`, `start(): Promise<void>`
  - `Task`: `{id: number, ref: string, title: string, status: string, priority: number, human: boolean, comments: number, project: string}`
  - `index.js`: `PROVIDERS = { kanzo }`, `pickProvider(saved: string|undefined, config: object) -> string` (saved if it is a key of both `config` and `PROVIDERS`, else the first such key)
  - `providers.json`: `{ "kanzo": {} }` (`url` optional)
  - `kanzo.resolveUrl(settings, readConfig: () => Promise<string|null>) -> Promise<string>`

- [ ] **Step 1: Write the failing tests** with a stubbed `globalThis.fetch` returning canned Kanzo JSON:
  - `tasks("duea", "todo")` from a `/api/board` reply keeps only that project and status and maps `ref` to `"duea#12"`, `comments` to the count.
  - `tasks(null, null)` returns every task.
  - `task(4)` maps `{task, comments:[{author, body, created_at}]}` to `{...task, description, comments:[{author, body, at}]}`.
  - `comment(4, "ok")` POSTs `{"body":"ok"}` to `/api/tasks/4/comments`; a 500 reply rejects.
  - `available()` is `true` when `/api/ping` returns `kanzo`, `false` when fetch throws.
  - `boardUrl()` is `http://localhost:4242/`, `boardUrl("duea")` is `http://localhost:4242/?project=duea` (check Kanzo's query name in its `app.js`; adjust the expected value if it differs).
  - `prompt({ref: "duea#12"})` is `Take kanzo task duea#12 and work on it.`
  - `pickProvider("gone", {kanzo: {}})` is `"kanzo"`.
  - `resolveUrl({url: "http://pi:9000"}, …)` is `http://pi:9000`; with a config text containing `port = 5050` it is `http://localhost:5050`; with no config it is `http://localhost:4242`.
  - `available()` is `false` when `/api/ping` answers anything other than `kanzo`.

- [ ] **Step 2: Run to see them fail**
  Run: `cd ~/.config/herdr-app/mods/c-studio-tasks && node --test test/`
  Expected: FAIL, modules not found.

- [ ] **Step 3: Implement `providers/kanzo.js`, `providers/index.js`, `providers.json`.** `watch` loops on `/api/events?since=<last>&wait=25`, calls `onChange` when `events` is non-empty, waits 10 s after an error, stops when the returned function is called. `create` resolves the URL once with `resolveUrl` (reading `config.toml` through `readTextFile` from `herdr`, passed in like `exec`). The unavailable message names the URL. `start()` runs `exec("kanzo", ["--no-open"])` detached only when imported inside Herdr: take `exec` and `readTextFile` as an optional second argument of `create(settings, {exec, readTextFile})` so tests do not need `herdr`.

- [ ] **Step 4: Run the tests**
  Run: `node --test test/`
  Expected: all pass.

- [ ] **Step 5: Check the live API by hand**
  Run: `node -e 'import("./providers/kanzo.js").then(async m=>{const p=m.create({});console.log(await p.available(),(await p.tasks(null,"todo")).length)})'`
  Expected: `true` and a number.

### Task 2: The panel mod

**Files:**
- Create: `~/.config/herdr-app/mods/c-studio-tasks/main.js`, `mod.json` (`{ "place": "none", "title": "C-Studio Tasks" }`), `jsconfig.json` and `gpui-kit.d.ts` copied from `mods/c-studio-changes/`, `kit.js` copied from `mods/c-studio-tabs/`
- Modify: `~/.config/herdr-app/layouts/c-studio.json` (add a third block `{"id": "tasks", "type": "block", "content": {"mod": "c-studio-tasks"}}` to `panel-body`)

**Interfaces:**
- Consumes: Task 1 `PROVIDERS`, `pickProvider`, `Provider`.
- Produces: a default-export view class; per-mod `localStorage` keys `project`, `status`, `filter` (`"all" | "human" | "agents"`).

- [ ] **Step 1: Build the view.** Look and corners like `c-studio-files` (`border_0().rounded(16)`, `glass()` from kit). Header row: project menu (with "All projects"), status menu (provider `statuses()`), segmented All / Human / Agents, ↗ (`exec("open", [boardUrl(project)])`), ⚙ menu of `Object.keys(config)` that saves `setShared("tasks.provider", name)`. List: one row per task – priority dot (P0 red, P1 orange, P2 none, P3 muted), ref, title (one line, ellipsis), comment count, a person icon when `human`. Clicking a row expands it: description (wrapped, at most 12 lines then "Open in board ↗"), comments (author · relative time, body wrapped), a text field + Send (disabled when blank; on error keep the text and show the message in red), the ▶ chat and + session buttons from Task 3 (stub them as no-ops here).
- [ ] **Step 2: States.** Loading; "No tasks" when the filtered list is empty; when `available()` is false: "Kanzo is not running" plus a **Start Kanzo** button if the provider has `start`, and retry `available()` every 10 s. Start `watch` in `init`, stop it on teardown; re-read the list on change.
- [ ] **Step 3: Validate**
  Run: `herdr-app check mods/c-studio-tasks && herdr-app status`
  Expected: no errors, `errors: []`.
- [ ] **Step 4: Look at it** with `"active": "tasks"` set temporarily in the layout's `panel-body` (the T button arrives in Task 4), in dark and light; check long text, an empty status, Kanzo stopped then started. Put `"active"` back to `files`.

### Task 3: Hand a task to an agent

**Files:**
- Create: `~/.config/herdr-app/mods/c-studio-tasks/agent.js`
- Test: `~/.config/herdr-app/mods/c-studio-tasks/test/agent.test.mjs`
- Modify: `~/.config/herdr-app/mods/c-studio-tasks/main.js` (wire the two buttons)

**Interfaces:**
- Produces: `sessionArgs(focused: {space?: {id}, cwd?: string, agent?: {app?: string}|null}|null, known: {key: string, name: string, run: string[]}[], prompt: string) -> {space?: string, folder?: string, name?: string, argv?: string[], task?: string, typePrompt: boolean}`
  - with an agent whose `app` matches a known `key` or `name` (case-insensitive): `{space, folder: cwd, name, argv: run, typePrompt: true}`
  - otherwise (shell, unknown agent, null): `{space, folder: cwd, typePrompt: true}` (a shell; the prompt is typed but not sent)
- Consumes: `focused()`, `shared("new-menu.agents")[machine]` (installed entries, as in `c-studio-launch/main.js:42`), `exec("hc", ["send", terminal, text])`, `exec("hc", ["keys", terminal, "enter"])`, `run("tab.new", args)`.

- [ ] **Step 1: Write the failing tests** for `sessionArgs`: Copilot focused → argv of the `copilot` entry and the cwd; Claude matched by name; shell (`agent: null`) → no argv; `focused` null → `{typePrompt: true}` only.
- [ ] **Step 2: Run to see them fail** – `node --test test/` → FAIL.
- [ ] **Step 3: Implement `sessionArgs`.** The prompt goes in after start with `hc send` (not `task`: Copilot takes `task` as a positional argument), so `typePrompt` is always true.
- [ ] **Step 4: Run the tests** – all pass.
- [ ] **Step 5: Wire the buttons.** ▶ chat: disabled with tooltip "No terminal beside" when `focused()?.terminal` is missing; otherwise `hc send` the prompt then `hc keys enter`. + session: `run("tab.new", {...args, focus: true})`, read the new tab's terminal from the result, wait until `agents()` reports it (at most 10 s; a shell: no wait), then `hc send` the prompt, and `hc keys enter` only when an agent was started.
- [ ] **Step 6: Try both** with Copilot and Claude in a demo space; `herdr-app check mods/c-studio-tasks`.

### Task 4: Toggle, key, docs, sync

**Files:**
- Modify: `~/.config/herdr-app/mods/c-studio-tabs/main.js:15` (`PANELS` gets `["tasks", "T", "Tasks  ⇧⌘T"]`) and `:43` (command `tasks` toggles the panel)
- Modify: `~/.config/herdr-app/keys.json` (`"cmd-shift-t": "c-studio-tabs.tasks"` in `layout:c-studio`; check first that cmd+shift+T is not bound elsewhere with `grep -n cmd-shift-t keys.json`)
- Modify (repo, after sync): `README.md`, `RECIPE.md`, `CHANGELOG.md` (an Unreleased section), `AGENTS.md` (the provider adapter, how to add a provider)

- [ ] **Step 1: Add the T button and command; validate** – `herdr-app check mods/c-studio-tabs && herdr-app status` → `errors: []`. Click T and press cmd+shift+T: the panel opens, the dock folds on the laptop width, the choice is remembered per space like F / C.
- [ ] **Step 2: Sync** – `cd ~/Developer/herdr-c-studio && ./sync.sh` exits 0 and `git status` shows `mods/c-studio-tasks/` and the layout/keys changes.
- [ ] **Step 3: Docs** – README feature line and the Tasks panel in the table of mods; RECIPE: panel contents and sizes; CHANGELOG: `## [Unreleased]` with "Tasks panel"; AGENTS: provider interface and the three places a new provider goes.
- [ ] **Step 4: Ask the user to test; on OK commit and push** as in Global Constraints.
