import test from "node:test";
import assert from "node:assert/strict";
import { createKanzo } from "../kanzo.js";

const ok = (data) => ({ ok: true, status: 200, json: async () => data, text: async () => typeof data === "string" ? data : JSON.stringify(data) });
const make = (fetch) => createKanzo({ base: "http://k", fetch });

test("board keeps one project and normalizes missing fields", async () => {
  const k = make(async () => ok({ tasks: [
    { id: 7, project: "a", title: "x", status: "todo", tags: "p1, q" },
    { id: 8, project: "b", title: "y", status: "todo" },
  ] }));
  const t = await k.board("a");
  assert.equal(t.length, 1);
  assert.equal(t[0].priority, 2);
  assert.equal(t[0].escalated, false);
  assert.deepEqual(t[0].waiting, []);
  assert.deepEqual(t[0].tags, ["p1", "q"]);
  assert.equal(t[0].ref, "a#7");
});

test("waiting_on becomes waiting", async () => {
  const k = make(async () => ok({ tasks: [{ id: 1, project: "a", waiting_on: [3, 4] }] }));
  assert.deepEqual((await k.board("a"))[0].waiting, [3, 4]);
});

test("ping is false when fetch throws", async () => {
  assert.equal(await make(async () => { throw new Error("down"); }).ping(), false);
});

test("ping is true on kanzo", async () => {
  assert.equal(await make(async () => ok("kanzo")).ping(), true);
});

test("patch sends JSON with PATCH", async () => {
  let seen;
  await make(async (url, init) => { seen = { url, ...init }; return ok({}); }).patch(7, { status: "review", escalated: true });
  assert.equal(seen.method, "PATCH");
  assert.equal(seen.url, "http://k/api/tasks/7");
  assert.equal(seen.body, '{"status":"review","escalated":true}');
});

test("a 500 rejects with the status", async () => {
  const k = make(async () => ({ ok: false, status: 500, text: async () => "boom" }));
  await assert.rejects(k.patch(1, {}), /Kanzo 500/);
});

test("events returns normalized shape", async () => {
  let url;
  const k = make(async (u) => { url = u; return ok({ events: [{ a: 1 }], last: "9" }); });
  assert.deepEqual(await k.events("5", "a"), { events: [{ a: 1 }], last: "9", reset: false });
  assert.match(url, /since=5&wait=25&project=a/);
});

test("events omits since when there is no cursor", async () => {
  let url;
  const k = make(async (u) => { url = u; return ok({ events: [], last: null }); });
  await k.events(null, "a", 0);
  assert.equal(url.includes("since="), false);
  assert.match(url, /wait=0&project=a/);
});

test("board tolerates a board without tasks", async () => {
  assert.deepEqual(await make(async () => ok({})).board("a"), []);
});

test("tags arriving as a JSON array are kept as-is", async () => {
  const k = make(async () => ok({ tasks: [{ id: 2, project: "a", tags: ["p1", "api"] }] }));
  assert.deepEqual((await k.board("a"))[0].tags, ["p1", "api"]);
});

test("projects lists slug and name", async () => {
  const k = make(async () => ok({ projects: [{ slug: "a", name: "Alpha" }, { slug: "b" }], tasks: [] }));
  assert.deepEqual(await k.projects(), [{ id: "a", name: "Alpha" }, { id: "b", name: "b" }]);
});
