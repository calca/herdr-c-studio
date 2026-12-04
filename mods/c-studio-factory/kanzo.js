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
    position: t.position ?? 0, waiting: t.waiting_on ?? [],
  };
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
    async comment(id, body) { await send("POST", `/api/tasks/${id}/comments`, { body, author: "factory" }); },
    async events(since, project, wait = 25) {
      const cursor = since ? `since=${encodeURIComponent(since)}&` : "";
      const q = `${cursor}wait=${wait}&project=${encodeURIComponent(project)}`;
      const d = await (await call(`/api/events?${q}`)).json();
      return { events: d.events ?? [], last: d.last ?? since, reset: !!d.reset };
    },
  };
}
