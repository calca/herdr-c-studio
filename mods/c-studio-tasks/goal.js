// A goal's tasks in the Tasks view: one mark and a short word each, in Mission Control's Factory
// vocabulary (c-studio-mc/main.js draws the same marks: pulsing dot, spinner, accent dot, done dot, ring).
// Plain JS so it can be tested.

// mark: "blocked" (Needs you), "working", "review", "done" or "queue".
export function childState(task) {
  const tags = task?.tags ?? [];
  if (task?.status === "done") return { mark: "done", word: "done" };
  if (task?.escalated && !tags.includes("merge")) return { mark: "blocked", word: "needs you" };
  if (task?.status === "doing") return { mark: "working", word: "working" };
  if (task?.status === "review") return { mark: "review", word: "review" };
  const waiting = task?.waiting ?? [];
  return { mark: "queue", word: waiting.length ? `after ${waiting.map((w) => `#${w}`).join(", ")}` : "queued" };
}

// "n/m done", or null with no tasks.
export function goalProgress(children) {
  const list = Array.isArray(children) ? children : [];
  return list.length ? `${list.filter((c) => c.status === "done").length}/${list.length} done` : null;
}

// Twin of MARK and spaceAccent in c-studio-mc/factory.js (mods cannot import across folders):
// a space's color key (shared "space.colors") as a hex, else `fallback`.
const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };
export function spaceAccent(colors, space, theme, fallback) {
  const key = space && space.name !== "~" ? colors?.[space.id] : null;
  if (!key) return fallback;
  if (key.startsWith("#")) return key.slice(0, 7);
  return MARK[key] ?? theme?.[key]?.slice(0, 7) ?? fallback;
}

// The Review mark's color, as Mission Control draws it: the factory space's color for a task of the
// factory project (shared "c-studio-factory": spaces[space].project), else the theme accent.
export function reviewAccent(factory, spaceList, colors, project, theme) {
  const accent = theme?.accent;
  const id = factory?.space;
  if (!id || !project || factory?.spaces?.[id]?.project !== project) return accent;
  return spaceAccent(colors, (spaceList ?? []).find((s) => s.id === id), theme, accent);
}
