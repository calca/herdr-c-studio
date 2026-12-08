// Kanzo HTTP client for the Factory engine (the API Kanzo's own board uses).
const DEFAULT_PORT = 4242;

export async function resolveUrl(settings, readConfig) {
  if (settings?.url) return settings.url.replace(/\/+$/, "");
  let text = null;
  try { text = await readConfig?.(); } catch { text = null; }
  const port = /^\s*port\s*=\s*(\d+)/m.exec(text ?? "")?.[1] ?? DEFAULT_PORT;
  return `http://localhost:${port}`;
}

const toTags = (t) => Array.isArray(t) ? t : String(t ?? "").split(",").map((s) => s.trim()).filter(Boolean);

function toTask(t) {
  return {
    id: t.id, ref: `${t.project}#${t.id}`, project: t.project, title: t.title, status: t.status,
    tags: toTags(t.tags), human: !!t.human, escalated: !!t.escalated, priority: t.priority ?? 2,
    position: t.position ?? 0, waiting: t.waiting_on ?? [], description: t.description ?? "", updatedAt: t.updated_at ?? null,
  };
}

// A get_task tool response ends with "Comments (N):" followed by one "- <author>, <date> UTC: <body>"
// line per comment; a body can itself span several lines, so only a new "\n- author, date UTC: " marks
// the next comment.
function lastCommentFrom(text) {
  const idx = text.indexOf("Comments (");
  if (idx === -1) return null;
  const section = text.slice(idx);
  const re = /\n- [^\n]*?, \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC: /g;
  let m, last = null;
  while ((m = re.exec(section))) last = m;
  if (!last) return null;
  return section.slice(last.index + last[0].length).trim();
}

function parseSse(text, id) {
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    try { const m = JSON.parse(line.slice(5)); if (m?.id === id) return m; } catch { /* not JSON */ }
  }
  return null;
}

function parseCurlResponse(raw) {
  let rest = raw ?? "";
  let statusLine = null;
  let headerLines = [];
  // `curl -i` prints one status-line + headers block per response; a request that triggers
  // "100 Continue" gets that block first, so skip it and keep the final (non-100) block.
  for (;;) {
    let sepLen = 4;
    let idx = rest.indexOf("\r\n\r\n");
    if (idx === -1) { sepLen = 2; idx = rest.indexOf("\n\n"); }
    if (idx === -1) break;
    const lines = rest.slice(0, idx).split(/\r?\n/);
    if (!lines[0]?.startsWith("HTTP/")) break;
    statusLine = lines[0];
    headerLines = lines.slice(1);
    rest = rest.slice(idx + sepLen);
    if (/^HTTP\/\S+\s+100\b/.test(statusLine)) continue;
    break;
  }
  const status = statusLine ? Number(statusLine.split(/\s+/)[1]) : 0;
  const headerMap = new Map();
  for (const line of headerLines) {
    const i = line.indexOf(":");
    if (i === -1) continue;
    headerMap.set(line.slice(0, i).trim().toLowerCase(), line.slice(i + 1).trim());
  }
  return {
    status, ok: status >= 200 && status < 300,
    headers: { get: (name) => headerMap.get(String(name).toLowerCase()) ?? null },
    text: async () => rest,
  };
}

// Herdr's `fetch` gives a Response without `headers` (needed to read `mcp-session-id`), so MCP
// calls go through `curl` via Herdr's `exec` instead. REST calls keep using `fetch`, which works.
export function curlFetch(exec) {
  return async function fetch(url, init = {}) {
    const argv = ["-s", "-i", "-X", init.method ?? "GET", "--max-time", "10"];
    for (const [k, v] of Object.entries(init.headers ?? {})) argv.push("-H", `${k}: ${v}`);
    if (init.body !== undefined) argv.push("--data-binary", init.body);
    argv.push(url);
    const r = await exec("curl", argv);
    if (r.code !== 0) throw new Error(`Kanzo: curl exited ${r.code}: ${(r.stderr || r.stdout || "").slice(0, 200)}`);
    return parseCurlResponse(r.stdout);
  };
}

// sleep(ms): mods have no setTimeout (Herdr's throws), so main.js passes cx.sleep; without it the
// wait resolves at once there (the DELETE is still capped by curl's --max-time).
export const timerSleep = (ms) => new Promise((resolve) => {
  try { setTimeout(resolve, ms); } catch { resolve(); }
});
export function createKanzo({ base, fetch: doFetch = globalThis.fetch, mcpFetch = doFetch, sleep = timerSleep }) {
  base = base.replace(/\/+$/, "");
  async function call(path, init) {
    const r = await doFetch(base + path, init);
    if (!r.ok) throw new Error(`Kanzo ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return r;
  }
  const send = (method, path, body) => call(path, {
    method, headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });

  return {
    async ping() {
      try { return (await (await call("/api/ping")).text()).trim() === "kanzo"; } catch { return false; }
    },
    async projects() {
      const d = await (await call("/api/board")).json();
      return (d.projects ?? []).map((p) => ({ id: p.slug, name: p.name ?? p.slug }));
    },
    async board(project) {
      const d = await (await call("/api/board")).json();
      return (d.tasks ?? []).filter((t) => t.project === project).map(toTask);
    },
    async patch(id, fields) { await send("PATCH", `/api/tasks/${id}`, fields); },
    // One MCP session per call: initialize, initialized, tools/call, then a DELETE capped at 5 s so a
    // hung server never blocks the caller. Throws `Kanzo: <message>` on a JSON-RPC or tool error.
    async mcp(tool, args) {
      const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
      const post = async (body, sid) => {
        const r = await mcpFetch(`${base}/mcp`, {
          method: "POST", headers: sid ? { ...headers, "mcp-session-id": sid } : headers, body: JSON.stringify(body),
        });
        if (!r.ok) throw new Error(`Kanzo ${r.status}: ${(await r.text()).slice(0, 200)}`);
        return r;
      };
      const init = await post({
        jsonrpc: "2.0", id: 1, method: "initialize",
        params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "factory", version: "0.3.0" } },
      });
      const sid = init.headers?.get?.("mcp-session-id");
      if (!sid) throw new Error("Kanzo: no MCP session id");
      try {
        await post({ jsonrpc: "2.0", method: "notifications/initialized" }, sid);
        const r = await post({
          jsonrpc: "2.0", id: 2, method: "tools/call",
          params: { name: tool, arguments: args },
        }, sid);
        const msg = parseSse(await r.text(), 2);
        if (!msg) throw new Error("Kanzo: no MCP response");
        if (msg.error) throw new Error(`Kanzo: ${msg.error.message ?? JSON.stringify(msg.error)}`);
        if (msg.result?.isError) throw new Error(`Kanzo: ${msg.result.content?.[0]?.text ?? "tool error"}`);
        return msg.result;
      } finally {
        const del = mcpFetch(`${base}/mcp`, { method: "DELETE", headers: { "mcp-session-id": sid } }).catch(() => {});
        await Promise.race([del, sleep(5000)]);
      }
    },
    // The REST API ignores `escalated` and `author`; MCP's update_task does both in one call.
    async escalate(ref, comment) {
      await this.mcp("update_task", { id: ref, status: "review", escalated: true, comment });
    },
    async update(ref, fields) {
      const args = { id: ref, ...fields };
      if (Array.isArray(args.tags)) args.tags = args.tags.join(",");
      await this.mcp("update_task", args);
    },
    async create({ project, title, description, tags, human, priority, waits_on }) {
      const args = { project, title };
      if (description !== undefined) args.description = description;
      if (tags !== undefined) args.tags = Array.isArray(tags) ? tags.join(",") : tags;
      if (human !== undefined) args.human = human;
      if (priority !== undefined) args.priority = priority;
      if (waits_on !== undefined) args.waits_on = waits_on;
      const result = await this.mcp("create_task", args);
      const text = result?.content?.[0]?.text ?? "";
      const m = /([A-Za-z0-9_-]+#\d+)/.exec(text);
      if (!m) throw new Error(`Kanzo: could not parse ref from "${text}"`);
      return { ref: m[1] };
    },
    async lastComment(ref) {
      const result = await this.mcp("get_task", { id: ref });
      const text = result?.content?.[0]?.text ?? "";
      return lastCommentFrom(text);
    },
    async events(since, project, wait = 25) {
      const cursor = since ? `since=${encodeURIComponent(since)}&` : "";
      const q = `${cursor}wait=${wait}&project=${encodeURIComponent(project)}`;
      const d = await (await call(`/api/events?${q}`)).json();
      return { events: d.events ?? [], last: d.last ?? since, reset: !!d.reset };
    },
  };
}
