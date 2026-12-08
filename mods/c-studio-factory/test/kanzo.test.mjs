import test from "node:test";
import assert from "node:assert/strict";
import { createKanzo, curlFetch, timerSleep } from "../kanzo.js";

const ok = (data) => ({ ok: true, status: 200, json: async () => data, text: async () => typeof data === "string" ? data : JSON.stringify(data) });
const make = (fetch) => createKanzo({ base: "http://k", fetch });

test("board keeps one project and normalizes missing fields", async () => {
  const k = make(async () => ok({ tasks: [
    { id: 7, project: "a", title: "x", status: "todo", tags: "p1, q", updated_at: "2026-12-01T10:00:00Z" },
    { id: 8, project: "b", title: "y", status: "todo" },
  ] }));
  const t = await k.board("a");
  assert.equal(t.length, 1);
  assert.equal(t[0].priority, 2);
  assert.equal(t[0].escalated, false);
  assert.deepEqual(t[0].waiting, []);
  assert.deepEqual(t[0].tags, ["p1", "q"]);
  assert.equal(t[0].ref, "a#7");
  assert.equal(t[0].updatedAt, "2026-12-01T10:00:00Z");
});

test("toTask returns description, empty string when absent", async () => {
  const k = make(async () => ok({ tasks: [
    { id: 7, project: "a", description: "hello" },
    { id: 8, project: "a" },
  ] }));
  const t = await k.board("a");
  assert.equal(t[0].description, "hello");
  assert.equal(t[1].description, "");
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

test("mcp sends initialize then tools/call and deletes the session", async () => {
  const { seen, fetch } = mcpFetch();
  const result = await make(fetch).mcp("get_task", { id: "p#29" });
  assert.deepEqual(seen.map((s) => s.method), ["POST", "POST", "POST", "DELETE"]);
  assert.equal(seen[0].body.method, "initialize");
  assert.equal(seen[1].body.method, "notifications/initialized");
  assert.equal(seen[2].body.params.name, "get_task");
  assert.deepEqual(seen[2].body.params.arguments, { id: "p#29" });
  assert.equal(seen[3].headers["mcp-session-id"], "S1");
  assert.equal(result.content[0].text, "Updated. Comment added as factory.");
});

test("mcp DELETE gives up after 5 s", { timeout: 10_000 }, async () => {
  const fetch = async (url, init) => {
    if (init.method === "DELETE") return new Promise(() => {});
    const hdr = { get: (n) => (n.toLowerCase() === "mcp-session-id" ? "S1" : null) };
    const body = init.body ? JSON.parse(init.body) : null;
    if (body?.method === "initialize") return { ok: true, status: 200, headers: hdr, text: async () => sse({ jsonrpc: "2.0", id: 1, result: {} }) };
    if (body?.method === "tools/call") return { ok: true, status: 200, headers: hdr, text: async () => result("done") };
    return { ok: true, status: 202, headers: hdr, text: async () => "" };
  };
  const started = Date.now();
  await make(fetch).mcp("get_task", { id: "p#1" });
  assert.ok(Date.now() - started >= 4900, "mcp() should wait out the 5 s DELETE timeout");
});

test("update joins tag arrays", async () => {
  const { seen, fetch } = mcpFetch();
  await make(fetch).update("p#1", { tags: ["a", "b"], status: "todo" });
  assert.equal(seen[2].body.params.name, "update_task");
  assert.deepEqual(seen[2].body.params.arguments, { id: "p#1", tags: "a,b", status: "todo" });
});

test("update leaves non-array tags alone", async () => {
  const { seen, fetch } = mcpFetch();
  await make(fetch).update("p#1", { status: "todo" });
  assert.deepEqual(seen[2].body.params.arguments, { id: "p#1", status: "todo" });
});

test("create returns the new ref", async () => {
  const call = sse({ jsonrpc: "2.0", id: 2, result: { content: [{ type: "text", text: "Created p#41" }] } });
  const { seen, fetch } = mcpFetch({ call });
  const r = await make(fetch).create({ project: "p", title: "New task" });
  assert.deepEqual(r, { ref: "p#41" });
  assert.equal(seen[2].body.params.name, "create_task");
  assert.deepEqual(seen[2].body.params.arguments, { project: "p", title: "New task" });
});

test("lastComment returns the last comment", async () => {
  const text = [
    "p#8 Title {tag}",
    "status: review, priority: P1, created 2026-12-02 16:28 UTC, updated 2026-12-02 16:51 UTC",
    "",
    "Some description.",
    "",
    "Comments (2):",
    "- me, 2026-12-02 16:48 UTC: first comment",
    "- claude-code, 2026-12-02 16:51 UTC: second comment\nspanning two lines",
  ].join("\n");
  const call = sse({ jsonrpc: "2.0", id: 2, result: { content: [{ type: "text", text }], isError: false } });
  const { fetch } = mcpFetch({ call });
  assert.equal(await make(fetch).lastComment("p#8"), "second comment\nspanning two lines");
});

test("lastComment returns null when there are no comments", async () => {
  const text = "p#8 Title {tag}\nstatus: review\n\nSome description.\n\nComments (0):";
  const call = sse({ jsonrpc: "2.0", id: 2, result: { content: [{ type: "text", text }], isError: false } });
  const { fetch } = mcpFetch({ call });
  assert.equal(await make(fetch).lastComment("p#8"), null);
});

function fakeExec(stdout, code = 0) {
  const seen = [];
  const exec = async (cmd, argv) => { seen.push({ cmd, argv }); return { code, stdout, stderr: "" }; };
  return { seen, exec };
}

test("curlFetch runs curl with method, headers and body, and parses status/headers/body", async () => {
  const { seen, exec } = fakeExec("HTTP/1.1 200 OK\r\nmcp-session-id: abc\r\ncontent-type: application/json\r\n\r\ndata: hi");
  const r = await curlFetch(exec)("http://k/mcp", { method: "POST", headers: { "x-a": "1" }, body: '{"a":1}' });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].cmd, "curl");
  assert.deepEqual(seen[0].argv, ["-s", "-i", "-X", "POST", "--max-time", "10", "-H", "x-a: 1", "--data-binary", '{"a":1}', "http://k/mcp"]);
  assert.equal(r.status, 200);
  assert.equal(r.ok, true);
  assert.equal(r.headers.get("mcp-session-id"), "abc");
  assert.equal(r.headers.get("MCP-SESSION-ID"), "abc");
  assert.equal(r.headers.get("missing"), null);
  assert.equal(await r.text(), "data: hi");
});

test("curlFetch skips a 100 Continue preamble", async () => {
  const { exec } = fakeExec("HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 202 Accepted\r\nmcp-session-id: s1\r\n\r\n");
  const r = await curlFetch(exec)("http://k/mcp", { method: "DELETE" });
  assert.equal(r.status, 202);
  assert.equal(r.headers.get("mcp-session-id"), "s1");
  assert.equal(await r.text(), "");
});

test("curlFetch defaults to GET and no body argument when init is omitted", async () => {
  const { seen, exec } = fakeExec("HTTP/1.1 200 OK\r\n\r\nok");
  await curlFetch(exec)("http://k/api/ping");
  assert.deepEqual(seen[0].argv, ["-s", "-i", "-X", "GET", "--max-time", "10", "http://k/api/ping"]);
});

test("curlFetch throws when curl itself fails", async () => {
  const { exec } = fakeExec("", 7);
  await assert.rejects(curlFetch(exec)("http://k/mcp", { method: "POST" }), /curl exited 7/);
});

test("mcp uses mcpFetch, not fetch, for the MCP session", async () => {
  const { seen: restSeen, fetch: restFetch } = mcpFetch();
  const { seen: mcpSeen, fetch: mcpOnlyFetch } = mcpFetch();
  const k = createKanzo({ base: "http://k", fetch: restFetch, mcpFetch: mcpOnlyFetch });
  await k.mcp("get_task", { id: "p#1" });
  assert.equal(restSeen.length, 0);
  assert.equal(mcpSeen.length, 4);
});

test("timerSleep resolves at once where setTimeout throws (Herdr)", async () => {
  const real = globalThis.setTimeout;
  globalThis.setTimeout = () => { throw new Error("`setTimeout` is not available in the shell"); };
  try { await timerSleep(5000); } finally { globalThis.setTimeout = real; }
});
