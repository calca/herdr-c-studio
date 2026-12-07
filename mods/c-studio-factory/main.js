// The Factory engine. As a pane it is an invisible host holding the lease; opened as a
// dialog it is the Factory's settings (Mission Control is where it is watched).
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Popup } from "gpui-base";
import { shared, setShared, props, spaces, panes, agents, theme, closeOverlay, openOverlay, exec, readTextFile, writeTextFile, home, appHome, nextCommand } from "herdr";
import { canLead } from "./lease.js";
import { resolveUrl, createKanzo, curlFetch } from "./kanzo.js";
import { emptyStore, configFor, withConfig, readiness, programsFrom, detectPrograms } from "./config.js";
import { plan } from "./plan.js";
import { branchFor, worktreePath, ensureWorktree, defaultBranch, workerPrompt, reviewerPrompt, leadPrompt, leadBranchFor, leadWorktreePath, argvFor, trustClaude } from "./launch.js";
import { mergeCheck, mergeBranch, cleanupBranch, diffStat } from "./merge.js";
import { wakeups, goalOf } from "./goals.js";
import { agentMap, escalationComment, tabName, buildSession, parseDo, findTab, buildStatus, worktreeRoot, withoutSession, graceSessions, restorable, nextCounts, deliver, withoutRequests, freshTags } from "./engine.js";

const LEASE = "c-studio-factory.lease";
const STORE = "c-studio-factory";
const SESSIONS = "c-studio-factory.sessions";
const STATUS = "c-studio-factory.status";
const COUNTS = "c-studio-factory.counts";
const INBOX = "c-studio-factory.inbox";
const REQUESTS = "c-studio-factory.requests";
const RESULTS = "c-studio-factory.results";
const WATCHING = "c-studio-mc.watching";
const WATCH_MS = 12000;

const TICK_MS = 5000;
const doCmd = async (name, args) => parseDo(await exec("herdr-app", ["do", name, JSON.stringify(args)]));
const mine = (s) => !s.machine;
const readStore = () => shared(STORE) ?? emptyStore();
const writeStore = (patch) => setShared(STORE, { ...readStore(), ...patch });

const withTags = (task, add) => [...new Set([...(task?.tags ?? []), ...add])];
const stopPending = (store) => Boolean(store.stopNow) && store.stopNow !== store.stopDone;

export default class StudioFactory extends View {
  init(_props, cx) {
    this.me = Math.random().toString(36).slice(2);
    this.leading = false;
    if (props()?.overlay) return this.initDialog(cx);
    this.leaderSince = null;
    this.prev = null; // the last board seen by this leader (ref -> task); null until seeded
    // Kanzo's MCP DELETE cap waits on the step loop's async cx (set below); until then it doesn't wait.
    this.loopCx = null;
    this.sleep = (ms) => (this.loopCx ? this.loopCx.sleep(ms) : Promise.resolve());
    cx.spawn(async (c) => {
      for (;;) {
        this.lead(Date.now());
        await c.sleep(2000);
      }
    });
    this.busy = false;
    cx.spawn(async (c) => {
      // Any instance records the request; the leader closes the tabs under its busy guard.
      for (;;) if ((await nextCommand()) === "stop-now") writeStore({ on: false, stopNow: Date.now() });
    });
    this.skip = new Set();
    this.lastStatus = null;
    this.hold = null;
    cx.spawn(async (c) => {
      this.loopCx = c;
      for (;;) {
        if (this.leading) await this.step();
        await c.sleep(TICK_MS);
      }
    });
    cx.spawn(async (c) => {
      let last = null, project = null;
      for (;;) {
        const p = configFor(readStore(), readStore().space).project;
        if (!this.leading || !p) { last = null; await c.sleep(2000); continue; }
        if (p !== project) { project = p; last = null; }
        try {
          const r = await (await this.kanzo()).events(last, p, 25);
          last = r.reset ? null : r.last;
        } catch { await c.sleep(10000); continue; }
        await this.step();
        await c.sleep(200);
      }
    });
  }

  // Only an engine with work (factory on, sessions, a stop request, Mission Control's Factory view
  // on screen) holds the lease, so an idle factory writes nothing.
  lead(now) {
    const store = readStore();
    const watched = Boolean(store.space) && now - (shared(WATCHING) ?? 0) < WATCH_MS;
    const wanted = store.on || watched || (shared(SESSIONS) ?? []).length > 0 || stopPending(store);
    if (!wanted) {
      this.leading = false;
      this.leaderSince = null;
      this.prev = null;
      const cur = shared(STATUS);
      const off = buildStatus({ on: false, sessions: [], cap: configFor(store, store.space).cap, tasks: null, error: null });
      if (cur && JSON.stringify(cur) !== JSON.stringify(off)) setShared(STATUS, off);
      return;
    }
    const was = this.leading;
    this.leading = canLead(shared(LEASE), this.me, now);
    if (this.leading) {
      setShared(LEASE, { owner: this.me, at: now });
      if (!was) { this.leaderSince = now; this.prev = null; }
    } else {
      this.leaderSince = null;
      this.prev = null;
    }
  }

  // Stop now: close every session's tab and put its task back to todo. The work stays on its
  // branch and worktree, which the next start reuses.
  async handleStop() {
    const store = readStore();
    if (!stopPending(store)) return null;
    const sessions = shared(SESSIONS) ?? [];
    let error = null;
    if (sessions.length) {
      const project = configFor(store, store.space).project;
      let tasks = null;
      let kanzo = null;
      try { kanzo = await this.kanzo(); tasks = project ? await kanzo.board(project) : []; } catch { /* retried next step */ }
      if (tasks === null) return "Kanzo not reachable; stop now will retry";
      const doing = new Set(restorable(sessions, tasks).map((s) => s.ref));
      for (const s of sessions) {
        const err = await this.closeTab(s, false);
        if (err) { error = err; continue; }
        if (s.role !== "lead" && doing.has(s.ref)) {
          try { await kanzo.patch(s.id, { status: "todo" }); } catch (e) { error = `${s.ref}: ${String(e?.message ?? e)}`; continue; }
        }
        if (s.role === "reviewer") {
          const task = tasks.find((x) => x.ref === s.ref);
          if (task?.tags.includes("reviewing")) {
            try { await kanzo.update(s.ref, { tags: task.tags.filter((g) => g !== "reviewing") }); } catch (e) { error = `${s.ref}: ${String(e?.message ?? e)}`; continue; }
          }
        }
        this.dropSession(s);
      }
      if (error) return error;
    }
    writeStore({ stopDone: store.stopNow });
    return null;
  }

  async kanzo() {
    this.base ??= resolveUrl(null, () => readTextFile(`${home()}/kanzo/config.toml`));
    return createKanzo({ base: await this.base, mcpFetch: curlFetch(exec), sleep: this.sleep });
  }

  publish(fields) {
    const sessions = shared(SESSIONS) ?? [];
    const cur = shared(STATUS);
    let error = fields.error;
    // An error written elsewhere (stop now) survives the step in flight and the next one.
    if (cur && JSON.stringify(cur) !== JSON.stringify(this.lastStatus) && cur.error) this.hold = { error: cur.error, left: 2 };
    if (this.hold) {
      error = error ?? this.hold.error;
      if (--this.hold.left <= 0) this.hold = null;
    }
    this.lastStatus = buildStatus({ ...fields, sessions, error, stats: this.stats, summaries: this.summaries, results: shared(RESULTS) });
    if (JSON.stringify(this.lastStatus) !== JSON.stringify(cur)) setShared(STATUS, this.lastStatus);
  }

  async step() {
    if (this.busy || !this.leading) return;
    this.busy = true;
    let fields = { on: false, cap: configFor(readStore(), readStore().space).cap, tasks: null, error: null };
    try {
      const stopError = await this.handleStop();
      if (stopError) this.hold = { error: stopError, left: 3 };
      fields = await this.runStep();
    } catch (e) {
      fields.error = String(e?.message ?? e);
    } finally {
      this.busy = false;
    }
    if (this.leading) this.publish(fields);
  }

  async runStep() {
    const store = readStore();
    const c = configFor(store, store.space);
    const ready = readiness(store, spaces().filter(mine).map((x) => x.id), (await this.programsNow()).map((p) => p.key));
    const on = store.on && ready.ok;
    if (!on) this.skip.clear();
    const out = { on, cap: c.cap, tasks: null, error: store.on && !ready.ok ? ready.why : null };
    // Not ready blocks only new starts; sessions are still watched while the project is known.
    if (!c.project) return out;
    const kanzo = await this.kanzo();
    try { out.tasks = await kanzo.board(c.project); } catch { out.error = "Kanzo not reachable"; return out; }

    const sessions = graceSessions(shared(SESSIONS) ?? [], this.leaderSince);
    const counts = shared(COUNTS) ?? {};
    const actions = plan({ on, cap: c.cap, tasks: out.tasks, sessions, agents: agentMap(agents()), skip: this.skip, now: Date.now(), counts });
    const byRef = new Map(out.tasks.map((x) => [x.ref, x]));
    const done = [];
    const failed = new Set();
    for (const a of actions) {
      if (!this.leading) break;
      try {
        if (a.kind === "start") {
          if (!readStore().on) { failed.add(a.task.ref); continue; }
          const err = await this.startSession(a.task, a.role, !!a.resume, store.space, c, kanzo);
          if (err) { this.skip.add(a.task.ref); out.error = `${a.task.ref}: ${err}`; }
          // `reviewing` is added only for a session that was really recorded.
          if (a.role === "reviewer" && (err || !(shared(SESSIONS) ?? []).some((x) => x.ref === a.task.ref && x.role === "reviewer"))) failed.add(a.task.ref);
        } else if (a.kind === "tag") {
          if (failed.has(a.task.ref)) continue;
          await kanzo.update(a.task.ref, { tags: withTags(a.task, a.add) });
        } else if (a.kind === "close") {
          const err = await this.closeTab(a.session);
          if (err) out.error = err;
          else if (a.session.role === "lead" && byRef.get(a.session.ref)?.tags.includes("finished")) this.clearInbox(a.session.goal);
        } else if (a.kind === "escalate") {
          // One MCP call sets status, flag and comment; the session is kept if it fails.
          const task = byRef.get(a.session.ref);
          await kanzo.update(a.session.ref, { status: "review", escalated: true, tags: withTags(task, ["factory"]), comment: escalationComment(a.reason, a.session) });
          this.dropSession(a.session);
        } else if (a.kind === "ask") {
          const task = byRef.get(a.session.ref);
          await kanzo.update(a.session.ref, { status: "review", tags: withTags(task, ["ask", "factory"]), comment: escalationComment(a.reason, a.session) });
        } else if (a.kind === "route") {
          await kanzo.update(a.task.ref, { escalated: true, tags: withTags(a.task, ["factory"]) });
        } else if (a.kind === "escalate-goal") {
          const task = byRef.get(a.session.ref);
          await kanzo.update(a.session.ref, { status: "review", escalated: true, tags: withTags(task, ["factory"]), comment: escalationComment("blocked", a.session) });
        } else if (a.kind === "too-many") {
          await kanzo.update(a.goal.ref, { status: "review", escalated: true, tags: withTags(a.goal, ["factory"]), comment: "This goal has more than 15 tasks. The factory won't let its lead add more: please look at the plan." });
        } else if (a.kind === "escalate-task") {
          await kanzo.update(a.task.ref, { status: "review", escalated: true, tags: withTags(a.task, ["factory"]), comment: "This task came back from review 3 times. The factory stopped retrying it: please look." });
        } else if (a.kind === "forget") {
          this.dropSession(a.session);
        }
        done.push(a);
      } catch (e) {
        out.error = `${a.task?.ref ?? a.session?.ref ?? a.goal?.ref}: ${String(e?.message ?? e)}`;
      }
    }
    if (!this.leading) return out;
    setShared(COUNTS, nextCounts(counts, this.prev, out.tasks, done));
    out.error = out.error ?? (await this.wake(kanzo, out.tasks));
    this.prev = byRef;
    await this.handleRequests(kanzo, c, store.space, out.tasks);
    await this.updateStats(c, store.space, out.tasks);
    await this.updateSummaries(kanzo, out.tasks);
    return out;
  }

  // The to-merge card's summary: the first line of the task's last comment, cached per ref so a
  // task already in the merge column is not re-fetched on every pass. A ref that leaves the merge
  // column (sent back, merged) drops out of the cache, so it is fetched again if it comes back.
  async updateSummaries(kanzo, tasks) {
    this.summaries ??= {};
    this.mergeRefs ??= new Set();
    const merge = new Set((tasks ?? []).filter((t) => t.status === "review" && t.escalated && t.tags.includes("merge")).map((t) => t.ref));
    for (const ref of this.mergeRefs) if (!merge.has(ref)) { this.mergeRefs.delete(ref); delete this.summaries[ref]; }
    for (const ref of merge) {
      if (this.mergeRefs.has(ref)) continue;
      this.mergeRefs.add(ref);
      try {
        const text = await kanzo.lastComment(ref);
        this.summaries[ref] = (text ?? "").split("\n")[0] || null;
      } catch { /* the card shows no summary */ }
    }
  }

  clearInbox(goal) {
    const inbox = { ...(shared(INBOX) ?? {}) };
    if (goal in inbox) { delete inbox[goal]; setShared(INBOX, inbox); }
  }

  // Queue wake-ups for the leads from what changed since the last pass, then send them to idle
  // leads. The first pass of a new leader only seeds `prev`, so nothing is replayed.
  async wake(kanzo, tasks) {
    const sessions = shared(SESSIONS) ?? [];
    const leads = sessions.filter((s) => s.role === "lead");
    if (this.prev) {
      const was = (t) => this.prev.get(t.ref);
      const asked = (t) => t.status === "review" && t.tags.includes("ask") && !(was(t)?.status === "review" && was(t).tags.includes("ask"));
      const sentBack = (t) => t.status === "todo" && was(t)?.status === "review" && was(t).tags.includes("merge");
      // New questions and send-backs: the lead's message carries the comment's first line.
      const fresh = tasks.filter((t) => goalOf(t) !== null && (asked(t) || sentBack(t)));
      for (const t of fresh) {
        try { t.comment = await kanzo.lastComment(t.ref); } catch { /* the title stands in */ }
      }
      const events = wakeups(this.prev, tasks, leads);
      if (events.length) {
        const inbox = { ...(shared(INBOX) ?? {}) };
        for (const e of events) inbox[e.goal] = [...(inbox[e.goal] ?? []), e.text];
        setShared(INBOX, inbox);
      }
    }
    const inbox = shared(INBOX) ?? {};
    const { send } = deliver(inbox, leads, agentMap(agents()));
    const errors = [];
    for (const m of send) {
      const goal = leads.find((l) => l.terminal === m.terminal).goal;
      const r = await exec("hc", ["send", m.terminal, m.text]).catch(() => ({ code: 1 }));
      if (r.code !== 0) { errors.push(`${leads.find((l) => l.terminal === m.terminal).ref}: could not send the update to its lead`); continue; }
      // Re-read: lines queued while sending stay.
      const now = { ...(shared(INBOX) ?? {}) };
      const rest = (now[goal] ?? []).slice((inbox[goal] ?? []).length);
      if (rest.length) now[goal] = rest; else delete now[goal];
      setShared(INBOX, now);
    }
    return errors[0] ?? null;
  }

  // Requests written by other mods: goal, merge and sendback.
  async handleRequests(kanzo, c, spaceId, tasks) {
    const mine = (shared(REQUESTS) ?? []).filter((r) => ["goal", "merge", "sendback"].includes(r.kind));
    if (!mine.length) return;
    const results = { ...(shared(RESULTS) ?? {}) };
    for (const r of mine) {
      if (!this.leading) return;
      if (results[r.id]) continue;
      try {
        if (r.kind === "goal") {
          if (!c.project) throw new Error("No project chosen for the factory");
          await kanzo.create({ project: c.project, title: r.title, description: r.description, tags: ["goal"], human: true });
          results[r.id] = { ok: true };
        } else {
          results[r.id] = await this.gate(kanzo, r, spaceId, tasks);
        }
      } catch (e) {
        results[r.id] = { ok: false, error: String(e?.message ?? e) };
      }
      setShared(RESULTS, { ...(shared(RESULTS) ?? {}), [r.id]: results[r.id] });
    }
    setShared(REQUESTS, withoutRequests(shared(REQUESTS), mine.map((r) => r.id)));
  }

  // Merge or send back a task that waits for merge. Git runs only here, on the leader.
  async gate(kanzo, r, spaceId, tasks) {
    const task = (tasks ?? []).find((t) => t.ref === r.ref);
    if (!task || task.status !== "review" || !task.tags.includes("merge")) return { ok: false, error: "not waiting for merge" };
    const tags = task.tags.filter((g) => g !== "merge");
    if (r.kind === "sendback") {
      await kanzo.update(task.ref, { status: "todo", tags, comment: r.comment });
      return { ok: true };
    }
    const space = spaces().find((x) => x.id === spaceId);
    if (!space) throw new Error("No space chosen for the factory");
    const repo = space.folder;
    const base = await defaultBranch(repo, exec);
    const check = await mergeCheck({ repo, base, exec });
    if (!check.ok) return { ok: false, error: check.why };
    const branch = this.branchOf(task);
    const merged = await mergeBranch({ repo, base, branch, exec });
    if (merged.result === "error") return { ok: false, error: merged.error };
    if (merged.result === "conflict") {
      // Escalated already: dropping `merge` moves the card from To merge to Needs you; back in review it gets reviewed again.
      await kanzo.update(task.ref, { status: "review", escalated: true, tags: withTags(task, ["factory"]).filter((g) => g !== "merge"), comment: `Merge conflict with main: please resolve it on ${branch}, then clear Escalated so a reviewer re-checks it (or move it to todo for a worker).` });
      return { ok: false, error: "Conflicts with main — moved to Needs you" };
    }
    let note;
    try {
      const root = worktreeRoot(await readTextFile(`${appHome()}/settings.json`), home());
      const clean = await cleanupBranch({ repo, path: this.pathOf(root, repo, task), branch, exec });
      if (!clean.ok) note = `merged, but cleanup failed: ${clean.error}`;
    } catch (e) {
      note = `merged, but cleanup failed: ${String(e?.message ?? e)}`;
    }
    try {
      await kanzo.update(task.ref, { status: "done", tags });
    } catch (e) {
      return { ok: false, error: `merged, but Kanzo was not updated (${String(e?.message ?? e)}): click Merge again` };
    }
    return note ? { ok: true, note } : { ok: true };
  }

  branchOf(task) { return task.tags.includes("goal") ? leadBranchFor(task) : branchFor(task); }

  pathOf(root, repo, task) { return task.tags.includes("goal") ? leadWorktreePath(root, repo, task) : worktreePath(root, repo, task); }

  // Diff stats for the tasks that wait on a human, cached by the branch head.
  async updateStats(c, spaceId, tasks) {
    const space = spaces().find((x) => x.id === spaceId);
    this.stats ??= {};
    this.statCache ??= new Map();
    if (!space) return;
    const stats = {};
    let base = null;
    for (const t of tasks ?? []) {
      if (!(t.status === "review" && t.tags.includes("merge"))) continue;
      try {
        const branch = this.branchOf(t);
        const head = await exec("git", ["rev-parse", branch], { cwd: space.folder });
        if (head.code !== 0) continue;
        const sha = String(head.stdout).trim();
        const hit = this.statCache.get(branch);
        if (hit?.sha === sha) { stats[t.ref] = hit.stat; continue; }
        base ??= await defaultBranch(space.folder, exec);
        const stat = await diffStat({ repo: space.folder, base, branch, exec });
        this.statCache.set(branch, { sha, stat });
        stats[t.ref] = stat;
      } catch { /* the card shows no stat */ }
    }
    this.stats = stats;
    const live = new Set(Object.keys(stats).map((ref) => this.branchOf(tasks.find((t) => t.ref === ref))));
    for (const k of [...this.statCache.keys()]) if (!live.has(k)) this.statCache.delete(k);
  }

  dropSession(s) {
    setShared(SESSIONS, withoutSession(shared(SESSIONS) ?? [], s));
  }

  async closeTab(s, drop = true) {
    if (s.tab) {
      const r = await doCmd("tab.close", { id: s.tab, confirmed: true });
      if (!r.ok) return `${s.ref}: ${r.error}`;
    }
    if (drop) this.dropSession(s);
    return null;
  }

  // Returns an error text, or null once the session's tab is open and recorded.
  async startSession(task, role, resume, spaceId, c, kanzo) {
    const space = spaces().find((x) => x.id === spaceId);
    let wt, prompt;
    try {
      const raw = await readTextFile(`${appHome()}/settings.json`);
      const root = worktreeRoot(raw, home());
      const lead = role === "lead";
      wt = await ensureWorktree({ repo: space.folder, root, task, exec, ...(lead ? { branch: leadBranchFor(task), path: leadWorktreePath(root, space.folder, task) } : {}) });
      if (c.program === "claude") await this.trustFolder(wt.path);
      if (role === "reviewer") prompt = reviewerPrompt(task, wt, await defaultBranch(space.folder, exec));
      else prompt = lead ? leadPrompt(task, wt, { resume }) : workerPrompt(task, wt);
    } catch (e) {
      return String(e?.message ?? e);
    }
    if (!this.leading) return "lost leadership";
    if (!readStore().on) return null;
    // Workers and new leads move their task to doing; a reviewer's task is already in review.
    const moves = role === "worker" || (role === "lead" && !resume);
    if (moves) await kanzo.patch(task.id, { status: "doing" });
    const fresh = role === "worker" ? freshTags(task.tags) : null;
    if (fresh) await kanzo.update(task.ref, { tags: fresh }).catch(() => {}); // best effort: the work starts anyway
    const putBack = () => (moves ? kanzo.patch(task.id, { status: "todo" }).catch(() => {}) : Promise.resolve());
    // Stop now writes on:false first, so a start that began earlier backs out here.
    if (!readStore().on) { await putBack(); return null; }
    const argv = argvFor(c.program, role, c.models[role], prompt);
    const r = await doCmd("tab.new", { space: spaceId, folder: wt.path, name: tabName(task, role === "reviewer" ? "review" : role), argv, focus: false });
    if (!r.ok) {
      await putBack();
      return r.error;
    }
    const tab = r.data.tab ?? findTab(panes(), r.data.terminal);
    if (!readStore().on) {
      if (tab) await doCmd("tab.close", { id: tab, confirmed: true });
      await putBack();
      return null;
    }
    setShared(SESSIONS, [...(shared(SESSIONS) ?? []), buildSession(task, wt, { ...r.data, tab }, Date.now(), role)]);
    return null;
  }

  async trustFolder(path) {
    const file = `${home()}/.claude.json`;
    for (let attempt = 0; ; attempt++) {
      const text = await readTextFile(file);
      try {
        await writeTextFile(file, JSON.stringify(trustClaude(text ? JSON.parse(text) : {}, path), null, 2), text);
        return;
      } catch (e) {
        if (attempt >= 1) throw e;
      }
    }
  }

  initDialog(cx) {
    this.projects = null; // null while loading, [] when Kanzo is out of reach
    this.menu = null; // the open popup menu: "space" or "project"
    this.modelsOpen = false;
    this.models = {};
    const store = readStore();
    if (!store.space || !spaces().some((s) => s.id === store.space)) {
      const first = spaces().find(mine);
      if (first && !store.on) writeStore({ space: first.id });
    }
    for (const key of ["worker", "reviewer", "lead"]) {
      const input = InputState.new({ placeholder: "Default" });
      input.on("change", (_e, c) => this.setConfig({ models: { [key]: input.value() } }, c, false));
      this.models[key] = { input, for: null };
    }
    this.programsNow().then(() => cx.notify());
    cx.spawn(async (c) => {
      try {
        const base = await resolveUrl(null, () => readTextFile(`${home()}/kanzo/config.toml`));
        this.projects = await createKanzo({ base }).projects();
      } catch { this.projects = []; }
      c.notify();
    });
  }

  setConfig(patch, cx, redraw = true) {
    const space = readStore().space;
    if (!space) return;
    setShared(STORE, withConfig(readStore(), space, patch));
    if (redraw) cx.notify();
  }

  pickSpace(id, cx) {
    writeStore({ space: id });
    cx.notify();
  }

  start(cx) {
    const s = readStore();
    if (!readiness(s, spaces().filter(mine).map((x) => x.id), this.programs().map((p) => p.key)).ok) return;
    writeStore({ on: true });
    cx.notify();
  }

  // The launcher's cached list when this machine has one, else a detection cached in this instance.
  programs() {
    const cached = (shared("new-menu.agents") ?? {})[""];
    return cached ? programsFrom(cached) : this.detected ?? [];
  }

  async programsNow() {
    if (!(shared("new-menu.agents") ?? {})[""]) this.detected ??= await (this.detecting ??= detectPrograms(exec));
    return this.programs();
  }

  close() {
    closeOverlay(props().overlay);
  }

  askStopNow() {
    const n = (shared(SESSIONS) ?? []).length;
    openOverlay({
      mod: "confirm", kind: "dialog", width: 400, height: 190,
      props: {
        title: "Stop the factory now?",
        detail: n ? `This closes ${n} factory tab${n === 1 ? "" : "s"}, including work in progress.` : "No factory tabs are open; the factory just turns off.",
        command: { name: "c-studio-factory.stop-now" },
      },
    });
  }

  render(cx) {
    if (!props()?.overlay) return div();
    const t = theme();
    const fg = t.foreground;
    const store = readStore();
    const list = spaces().filter(mine);
    const space = store.space && list.some((s) => s.id === store.space) ? store.space : null;
    const c = configFor(store, space);
    const programs = this.programs();
    const ready = readiness(store, list.map((s) => s.id), programs.map((p) => p.key));
    const sessions = shared(SESSIONS) ?? [];
    const locked = Boolean(store.on);
    const line = fg + "12";

    // Each space shows its own remembered model names.
    for (const [key, m] of Object.entries(this.models)) {
      if (m.for !== space) { m.input.set_value(c.models[key] ?? ""); m.for = space; }
    }

    // System Settings: one grouped list, label on the left, the control on the right.
    const row = (id, label, control, last) => h_flex().id(id).h(42).px(14).gap(12).items_center()
      .when(!last, (d) => d.border_b(1).border_color(line))
      .child(div().flex_1().text_size(13).text_color(fg).child(label))
      .child(control);
    const group = (id, ...rows) => v_flex().id(id).rounded(10).bg(fg + "0a").border(1).border_color(line).children(rows)
      .when(locked, (d) => d.opacity(0.5));
    const quiet = (text) => div().text_size(12.5).text_color(t.dim).child(text);

    // A pop-up button: the value and a chevron; the list opens under it.
    const menu = (id, value, options, pick) => {
      const open = this.menu === id && !locked;
      const trigger = h_flex().id(`${id}-btn`).h(26).pl(10).pr(7).gap(6).items_center().rounded(7).cursor_pointer()
        .bg(open ? fg + "1f" : fg + "12").hover((h) => h.bg(fg + "1f"))
        .when(!locked, (d) => d.on_click((_e, c2) => { this.menu = open ? null : id; c2.notify(); }))
        .child(div().max_w(200).truncate().text_size(12.5).text_color(value ? fg : t.dim).child(value ?? "Choose…"))
        .child(svg("mods/workspace-chrome/chevron-down.svg").size(12).flex_none().text_color(t.muted));
      return Popup.new(`${id}-pop`, trigger).anchor("top_right")
        .when(open, (el) => el.content(v_flex().id(`${id}-list`).min_w(200).max_h(220).overflow_y_scroll().p(5).rounded(9)
          .bg(t.popover.slice(0, 7)).border(1).border_color(fg + "1a").shadow_lg()
          .children(options.map((o) => h_flex().id(`${id}-${o.id}`).h(28).px(9).gap(8).items_center().rounded(6).cursor_pointer()
            .hover((h) => h.bg(t.accent).text_color(t.accent_foreground)).text_color(fg).text_size(12.5)
            .on_click((_e, c2) => { this.menu = null; pick(o.id, c2); })
            .child(div().w(12).flex_none().child(o.on ? svg("mods/workspace-chrome/check.svg").size(12) : div()))
            .child(div().flex_1().truncate().child(o.name))))));
    };

    // A segmented control (one choice of a few).
    const segments = (id, options, pick) => h_flex().id(id).h(26).p(2).gap(2).rounded(7).bg(fg + "12")
      .children(options.map((o) => div().id(`${id}-${o.id}`).h_full().px(12).flex().items_center().rounded(5).text_size(12.5)
        .when(o.on, (d) => d.bg(t.raised).font_medium().text_color(fg).shadow_sm())
        .when(!o.on, (d) => d.text_color(t.muted))
        .when(!locked && !o.on, (d) => d.cursor_pointer().hover((h) => h.text_color(fg)).on_click((_e, c2) => pick(o.id, c2)))
        .child(o.name)));

    // A stepper: − n +.
    const stepBtn = (id, icon, ok, action) => div().id(id).w(26).h_full().flex().items_center().justify_center()
      .text_color(ok ? fg : t.dim).when(ok && !locked, (d) => d.cursor_pointer().hover((h) => h.bg(fg + "14")).on_click(action))
      .child(svg(`mods/workspace-chrome/${icon}.svg`).size(12));
    const stepper = h_flex().id("cap").h(26).rounded(7).bg(fg + "12").overflow_hidden().items_center()
      .child(stepBtn("cap-down", "minus", c.cap > 1, () => space && this.setConfig({ cap: c.cap - 1 }, cx)))
      .child(div().w(26).flex().justify_center().text_size(12.5).font_medium().text_color(fg).child(String(c.cap)))
      .child(stepBtn("cap-up", "plus", c.cap < 6, () => space && this.setConfig({ cap: c.cap + 1 }, cx)));

    const sw = div().id("factory-switch").w(34).h(20).p(2).flex_none().flex().items_center().rounded(10)
      .bg(store.on ? t.accent : fg + "26").when(store.on, (d) => d.justify_end())
      .when(store.on || ready.ok, (d) => d.cursor_pointer().on_click(() => (store.on ? (writeStore({ on: false }), cx.notify()) : this.start(cx))))
      .when(!store.on && !ready.ok, (d) => d.opacity(0.5))
      .child(div().size(16).rounded(8).bg("#ffffff").shadow_sm());

    const button = (id, label, primary, action) => div().id(id).h(28).px(14).flex().items_center().rounded(7).cursor_pointer()
      .text_size(13).font_medium().bg(primary ? t.accent : t.raised).text_color(primary ? t.accent_foreground : fg)
      .hover((s) => s.opacity(0.85)).on_click(action).child(label);

    const projectName = (this.projects ?? []).find((p) => p.id === c.project)?.name ?? c.project;
    const projectControl = this.projects === null ? quiet("Loading…")
      : this.projects.length ? menu("project", projectName, this.projects.map((p) => ({ ...p, on: p.id === c.project })), (id, c2) => space && this.setConfig({ project: id }, c2))
      : quiet("Kanzo isn't reachable");
    const spaceControl = list.length ? menu("space", list.find((s) => s.id === space)?.name ?? null, list.map((s) => ({ id: s.id, name: s.name, on: s.id === space })), (id, c2) => this.pickSpace(id, c2))
      : quiet("No spaces on this machine");
    const programControl = programs.length ? segments("program", programs.map((p) => ({ id: p.key, name: p.name, on: p.key === c.program })), (id, c2) => space && this.setConfig({ program: id }, c2))
      : quiet("Install copilot or claude");

    const error = shared(STATUS)?.error ?? null;
    const note = error ? div().flex_1().min_w(0).text_size(12).text_color(t.blocked).child(error)
      : !store.on && !ready.ok ? div().flex_1().min_w(0).text_size(12).text_color(t.muted).child(ready.why)
      : locked ? div().flex_1().min_w(0).text_size(12).text_color(t.muted).child("Turn the factory off to change its settings.")
      : div().flex_1();

    return v_flex().id("c-studio-factory").size_full().p(20).gap(14).bg(t.popover.slice(0, 7) + "eb")
      .on_key_down((e, kcx) => {
        if (e.key !== "escape" && e.key !== "enter") return;
        if (e.key === "escape" && this.menu) { this.menu = null; kcx.notify(); } else this.close();
        kcx.stop_propagation();
      })
      .child(h_flex().gap(12).items_start()
        .child(v_flex().flex_1().min_w(0).gap(3)
          .child(div().text_size(15).font_semibold().text_color(fg).child("Factory"))
          .child(div().w_full().text_size(12.5).text_color(t.muted).child("Agents take the project's tasks, each in its own worktree.")))
        .child(div().flex_none().pt(2).child(sw)))
      .child(v_flex().id("factory-form").flex_1().min_h(0).overflow_y_scroll().gap(14)
        .child(group("g-main",
          row("r-space", "Space", spaceControl),
          row("r-project", "Kanzo project", projectControl),
          row("r-program", "Agent program", programControl),
          row("r-cap", "Agents at once", stepper, true)))
        .child(v_flex().gap(6)
          .child(h_flex().id("models-toggle").gap(5).items_center().cursor_pointer()
            .on_click(() => { this.modelsOpen = !this.modelsOpen; cx.notify(); })
            .child(svg(`mods/workspace-chrome/chevron-${this.modelsOpen ? "down" : "right"}.svg`).size(11).text_color(t.muted))
            .child(div().text_size(12).font_medium().text_color(t.muted).child("Models")))
          .when(this.modelsOpen, (el) => el.child(group("g-models",
            ...Object.entries(this.models).map(([key, m], i, all) => row(`r-m-${key}`, key[0].toUpperCase() + key.slice(1),
              div().w(190).child(Input.new(m.input).w_full().text_size(12.5)), i === all.length - 1)))))))
      .child(h_flex().gap(10).items_center()
        .child(note)
        .when(sessions.length > 0, (el) => el.child(div().id("stop-now").h(28).px(10).flex().items_center().rounded(7).cursor_pointer()
          .text_size(13).text_color(t.blocked).hover((h) => h.bg(t.blocked + "1a")).on_click(() => this.askStopNow()).child("Stop now…")))
        .child(button("done", "Done", true, () => this.close())));
  }
}
