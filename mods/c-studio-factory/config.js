// Factory settings, remembered per space in the shared store.
export const DEFAULTS = { project: null, program: null, cap: 3, models: { worker: "", reviewer: "", lead: "" } };

export const emptyStore = () => ({ on: false, space: null, spaces: {} });

export function configFor(store, spaceId) {
  const own = store?.spaces?.[spaceId] ?? {};
  return { ...DEFAULTS, ...own, models: { ...DEFAULTS.models, ...own.models } };
}

export function withConfig(store, spaceId, patch) {
  const base = store ?? emptyStore();
  const own = base.spaces?.[spaceId] ?? {};
  const models = patch.models ? { ...own.models, ...patch.models } : own.models;
  return { ...base, spaces: { ...base.spaces, [spaceId]: { ...own, ...patch, ...(models ? { models } : {}) } } };
}

export function readiness(store, spaceIds, programs) {
  const ok = { ok: true, why: null }, no = (why) => ({ ok: false, why });
  if (!store?.space) return no("Pick a space");
  if (!spaceIds.includes(store.space)) return no("The space is gone");
  const c = configFor(store, store.space);
  if (!c.project) return no("Pick a Kanzo project");
  if (!c.program) return no("Pick an agent program");
  if (!programs.includes(c.program)) return no(`${c.program} is not installed`);
  return ok;
}

export function programsFrom(known) {
  return (known ?? []).filter((p) => p.installed && (p.key === "copilot" || p.key === "claude"))
    .map(({ key, name, run }) => ({ key, name, run }));
}

const PROGRAM_NAMES = { copilot: "Copilot", claude: "Claude" };

// Fallback for a machine whose launcher never cached its agent list.
export async function detectPrograms(exec) {
  const found = await Promise.all(Object.keys(PROGRAM_NAMES).map(async (key) => {
    try { return (await exec("/bin/zsh", ["-lc", `command -v ${key}`])).code === 0; } catch { return false; }
  }));
  return Object.keys(PROGRAM_NAMES).filter((_, i) => found[i]).map((key) => ({ key, name: PROGRAM_NAMES[key], run: key }));
}

export function splitClosed(sessions, closed) {
  const kept = sessions.filter((_, i) => !closed[i]);
  return { kept, error: kept.length ? `Couldn't close ${kept.length} tab(s)` : null };
}
