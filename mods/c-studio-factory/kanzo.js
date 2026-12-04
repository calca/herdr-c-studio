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
    position: t.position ?? 0, waiting: t.waiting_on ?? [], description: t.description ?? "",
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

export function createKanzo({ base, fetch: doFetch = globalThis.fetch }) {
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
        const r = await doFetch(`${base}/mcp`, {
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
        const del = doFetch(`${base}/mcp`, { method: "DELETE", headers: { "mcp-session-id": sid } }).catch(() => {});
        await Promise.race([del, new Promise((resolve) => setTimeout(resolve, 5000))]);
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
