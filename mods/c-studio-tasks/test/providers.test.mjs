import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as kanzo from "../providers/kanzo.js";
import { PROVIDERS, pickProvider } from "../providers/index.js";

const BOARD = {
  statuses: ["todo", "doing", "review", "done"],
  projects: [{ id: 1, slug: "carriera", name: "Carriera" }, { id: 2, slug: "duea", name: "duea.page" }],
  tasks: [
    { id: 12, project: "duea", title: "Fix nav", status: "todo", priority: 1, human: false, comments: 2 },
    { id: 13, project: "duea", title: "Copy", status: "doing", priority: 2, human: true, comments: 0 },
    { id: 4, project: "carriera", title: "Map", status: "todo", priority: 2, human: false, comments: 0 },
  ],
};
let calls;
function serve(routes) {
  calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url, init });
    const path = new URL(url).pathname;
    const r = routes[path];
    if (r instanceof Error) throw r;
    if (r === undefined) return new Response("no", { status: 404 });
    const [status, body] = Array.isArray(r) ? r : [200, r];
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  };
}
const p = () => kanzo.create({ url: "http://localhost:4242" });
beforeEach(() => serve({ "/api/board": BOARD, "/api/ping": "kanzo" }));

test("tasks keeps one project and status and builds refs", async () => {
  const t = await p().tasks("duea", "todo");
  assert.deepEqual(t, [{ id: 12, ref: "duea#12", project: "duea", title: "Fix nav", status: "todo", priority: 1, human: false, comments: 2 }]);
});

test("tasks with no project or status returns every task", async () => {
  assert.equal((await p().tasks(null, null)).length, 3);
});

test("statuses and projects come from the board", async () => {
  assert.deepEqual(await p().statuses(), ["todo", "doing", "review", "done"]);
  assert.deepEqual(await p().projects(), [{ id: "carriera", name: "Carriera" }, { id: "duea", name: "duea.page" }]);
});

test("task maps description and comments", async () => {
  serve({ "/api/tasks/12": { task: { ...BOARD.tasks[0], description: "Do it" }, comments: [{ id: 1, task_id: 12, author: "copilot-cli", body: "Done", created_at: "2026-12-02T10:00:00Z" }] } });
  const t = await p().task(12);
  assert.equal(t.ref, "duea#12");
  assert.equal(t.description, "Do it");
  assert.deepEqual(t.comments, [{ author: "copilot-cli", body: "Done", at: "2026-12-02T10:00:00Z" }]);
});

test("comment posts the body", async () => {
  serve({ "/api/tasks/12/comments": {} });
  await p().comment(12, "ok");
  assert.equal(calls[0].init.method, "POST");
  assert.deepEqual(JSON.parse(calls[0].init.body), { body: "ok" });
});

test("setHuman patches the task's human flag", async () => {
  serve({ "/api/tasks/12": {} });
  await p().setHuman(12, true);
  assert.equal(calls[0].init.method, "PATCH");
  assert.deepEqual(JSON.parse(calls[0].init.body), { human: true });
});

test("setStatus patches the task's status", async () => {
  serve({ "/api/tasks/12": {} });
  await p().setStatus(12, "doing");
  assert.equal(calls[0].init.method, "PATCH");
  assert.deepEqual(JSON.parse(calls[0].init.body), { status: "doing" });
});

test("comment rejects on an HTTP error", async () => {
  serve({ "/api/tasks/12/comments": [500, "boom"] });
  await assert.rejects(p().comment(12, "ok"));
});

test("available is true only when ping answers kanzo", async () => {
  assert.equal(await p().available(), true);
  serve({ "/api/ping": "something else" });
  assert.equal(await p().available(), false);
  serve({ "/api/ping": new TypeError("fetch failed") });
  assert.equal(await p().available(), false);
});

test("boardUrl points at the board, a project or a task", () => {
  assert.equal(p().boardUrl(), "http://localhost:4242/");
  assert.equal(p().boardUrl("duea"), "http://localhost:4242/#duea");
  assert.equal(p().boardUrl("duea", 12), "http://localhost:4242/#duea/12");
});

test("prompt names the task ref", () => {
  assert.equal(p().prompt({ ref: "duea#12" }), "Take kanzo task duea#12 and work on it.");
});

test("resolveUrl prefers settings, then the config port, then 4242", async () => {
  assert.equal(await kanzo.resolveUrl({ url: "http://pi:9000/" }, async () => "port = 1"), "http://pi:9000");
  assert.equal(await kanzo.resolveUrl({}, async () => "# x\nport = 5050\n"), "http://localhost:5050");
  assert.equal(await kanzo.resolveUrl({}, async () => null), "http://localhost:4242");
  assert.equal(await kanzo.resolveUrl({}, async () => { throw new Error("no file"); }), "http://localhost:4242");
});

test("watch calls onChange when events arrive and stops", async () => {
  let n = 0;
  serve({ "/api/events": { events: [{ id: 1 }], last: "2" } });
  let stop;
  await new Promise((done) => { stop = p().watch(() => { n++; stop(); done(); }); });
  assert.equal(n, 1);
  assert.match(calls.at(-1).url, /wait=25/);
});

test("pickProvider falls back to the first known provider", () => {
  assert.ok(PROVIDERS.kanzo);
  assert.equal(pickProvider("gone", { kanzo: {} }), "kanzo");
  assert.equal(pickProvider("kanzo", { kanzo: {} }), "kanzo");
  assert.equal(pickProvider(undefined, {}), null);
});

test("watch waits with the injected sleep after an error", async () => {
  serve({ "/api/events": new TypeError("down") });
  const waits = [];
  let stop;
  await new Promise((done) => {
    const sleep = async (ms) => { waits.push(ms); stop(); done(); };
    stop = kanzo.create({ url: "http://localhost:4242" }, { sleep }).watch(() => {});
  });
  assert.deepEqual(waits, [10000]);
});

test("children lists a goal's tasks in its project, oldest first", async () => {
  serve({ "/api/board": { ...BOARD, tasks: [
    { id: 9, project: "duea", title: "B", status: "review", tags: ["g5", "merge"], escalated: true },
    { id: 7, project: "duea", title: "A", status: "todo", tags: "g5", waiting_on: [9] },
    { id: 8, project: "duea", title: "Other goal", status: "todo", tags: ["g55"] },
    { id: 6, project: "carriera", title: "Other project", status: "todo", tags: ["g5"] },
  ] } });
  const c = await p().children("duea", 5);
  assert.deepEqual(c.map((x) => [x.id, x.escalated, x.waiting, x.tags]), [[7, false, [9], ["g5"]], [9, true, [], ["g5", "merge"]]]);
});

test("task marks a goal by its tag", async () => {
  serve({ "/api/tasks/5": { task: { id: 5, project: "duea", title: "G", status: "doing", tags: ["goal"] }, comments: [] } });
  assert.equal((await p().task(5)).goal, true);
});
