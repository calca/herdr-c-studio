// Kanzo (github.com/emanuele-em/kanzo) through the HTTP API its own board uses.
const DEFAULT_PORT = 4242;
const WAIT = 25;
const RETRY_MS = 10000;

// settings.url wins (a remote or shared board); else the port in Kanzo's config.toml.
export async function resolveUrl(settings, readConfig) {
  if (settings?.url) return settings.url.replace(/\/+$/, "");
  let text = null;
  try { text = await readConfig?.(); } catch { text = null; }
  const port = /^\s*port\s*=\s*(\d+)/m.exec(text ?? "")?.[1] ?? DEFAULT_PORT;
  return `http://localhost:${port}`;
}

// deps: exec, readTextFile and home from "herdr"; sleep(ms) (mods have no setTimeout: pass cx.sleep).
export function create(settings = {}, { exec, readTextFile, home, sleep } = {}) {
  const pause = sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  let base = (settings.url ?? `http://localhost:${DEFAULT_PORT}`).replace(/\/+$/, "");
  const kanzoHome = settings.home ?? (home ? `${home}/kanzo` : null);
  const ready = resolveUrl(settings, kanzoHome && readTextFile ? () => readTextFile(`${kanzoHome}/config.toml`) : null)
    .then((u) => { base = u; });

  async function get(path, init) {
    await ready;
    const r = await fetch(base + path, init);
    if (!r.ok) throw new Error(`Kanzo ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return r;
  }
  const patch = (id, fields) => get(`/api/tasks/${id}`, {
    method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(fields),
  });
  const json = async (path) => (await get(path)).json();
  // Tags come as a list, or a comma string from older boards (as in c-studio-factory/kanzo.js).
  const toTags = (t) => Array.isArray(t) ? t : String(t ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const toTask = (t) => ({
    id: t.id, ref: `${t.project}#${t.id}`, project: t.project, title: t.title, status: t.status,
    priority: t.priority ?? 2, human: !!t.human, comments: t.comments ?? 0,
  });

  return {
    name: "Kanzo",
    get url() { return base; },
    async available() {
      try { return (await (await get("/api/ping")).text()).trim() === "kanzo"; } catch { return false; }
    },
    async statuses() { return (await json("/api/board")).statuses; },
    async projects() { return (await json("/api/board")).projects.map((p) => ({ id: p.slug, name: p.name })); },
    async tasks(project, status) {
      return (await json("/api/board")).tasks
        .filter((t) => (!project || t.project === project) && (!status || t.status === status))
        .map(toTask);
    },
    // A goal's tasks (the factory tags each one g<goal id>), oldest first.
    async children(project, id) {
      return (await json("/api/board")).tasks
        .filter((t) => t.project === project && toTags(t.tags).includes(`g${id}`))
        .sort((a, b) => a.id - b.id)
        .map((t) => ({ ...toTask(t), tags: toTags(t.tags), escalated: !!t.escalated, waiting: t.waiting_on ?? [] }));
    },
    async task(id) {
      const d = await json(`/api/tasks/${id}`);
      return {
        ...toTask({ ...d.task, comments: d.comments.length }), description: d.task.description ?? "",
        tags: toTags(d.task.tags), goal: toTags(d.task.tags).includes("goal"),
        comments: d.comments.map((c) => ({ author: c.author, body: c.body, at: c.created_at })),
      };
    },
    async comment(id, text) {
      await get(`/api/tasks/${id}/comments`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body: text }),
      });
    },
    async setHuman(id, human) { await patch(id, { human: !!human }); },
    async setStatus(id, status) { await patch(id, { status }); },
    boardUrl(project, task) {
      return `${base}/` + (project ? `#${project}` + (task ? `/${task}` : "") : "");
    },
    prompt(task) { return `Take kanzo task ${task.ref} and work on it.`; },
    watch(onChange) {
      let stopped = false, since = null;
      (async () => {
        while (!stopped) {
          try {
            const d = await json(`/api/events?wait=${WAIT}` + (since ? `&since=${encodeURIComponent(since)}` : ""));
            if (stopped) break;
            if (d.events?.length) onChange();
            since = d.last ?? since;
          } catch {
            await pause(RETRY_MS);
          }
        }
      })();
      return () => { stopped = true; };
    },
    ...(exec ? { async start() { await exec("sh", ["-c", "nohup kanzo --no-open >/dev/null 2>&1 &"]).catch(() => null); } } : {}),
  };
}
