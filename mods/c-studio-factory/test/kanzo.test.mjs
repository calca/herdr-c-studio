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

const sse = (obj) => `event: message\ndata: ${JSON.stringify(obj)}\n\n`;
const result = (text, isError = false) => sse({ jsonrpc: "2.0", id: 2, result: { content: [{ type: "text", text }], isError } });
function mcpFetch({ sid = "S1", call = result("Updated. Comment added as factory.") } = {}) {
  const seen = [];
  const fetch = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : null;
    seen.push({ url, method: init.method, headers: init.headers, body });
    const hdr = { get: (n) => (n.toLowerCase() === "mcp-session-id" ? sid : null) };
    if (body?.method === "initialize") return { ok: true, status: 200, headers: hdr, text: async () => sse({ jsonrpc: "2.0", id: 1, result: {} }) };
    if (body?.method === "tools/call") return { ok: true, status: 200, headers: hdr, text: async () => call };
    return { ok: true, status: 202, headers: hdr, text: async () => "" };
  };
  return { seen, fetch };
}

test("escalate runs initialize, initialized, update_task, then ends the session", async () => {
  const { seen, fetch } = mcpFetch();
  await make(fetch).escalate("p#29", "why");
  assert.deepEqual(seen.map((s) => s.method), ["POST", "POST", "POST", "DELETE"]);
  assert.ok(seen.every((s) => s.url === "http://k/mcp"));
  assert.equal(seen[0].headers.accept, "application/json, text/event-stream");
  assert.equal(seen[0].body.method, "initialize");
  assert.equal(seen[0].headers["mcp-session-id"], undefined);
  assert.equal(seen[1].body.method, "notifications/initialized");
  assert.equal(seen[1].headers["mcp-session-id"], "S1");
  assert.equal(seen[2].headers["mcp-session-id"], "S1");
  assert.equal(seen[2].body.params.name, "update_task");
  assert.deepEqual(seen[2].body.params.arguments, { id: "p#29", status: "review", escalated: true, comment: "why" });
  assert.equal(seen[3].headers["mcp-session-id"], "S1");
});

test("escalate picks the id 2 data line out of a multi-event SSE body", async () => {
  const call = sse({ jsonrpc: "2.0", method: "notifications/progress" }) + result("done");
  await make(mcpFetch({ call }).fetch).escalate("p#1", "c");
});

test("escalate rejects when the tool reports isError", async () => {
  await assert.rejects(make(mcpFetch({ call: result("no such task", true) }).fetch).escalate("p#1", "c"), /Kanzo: no such task/);
});

test("escalate rejects on a JSON-RPC error", async () => {
  const call = sse({ jsonrpc: "2.0", id: 2, error: { code: -32602, message: "bad args" } });
  await assert.rejects(make(mcpFetch({ call }).fetch).escalate("p#1", "c"), /Kanzo: bad args/);
});

test("escalate rejects without a session id", async () => {
  await assert.rejects(make(mcpFetch({ sid: null }).fetch).escalate("p#1", "c"), /session/);
});
