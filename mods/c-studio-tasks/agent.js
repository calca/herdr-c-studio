// Hands a task's prompt to an agent: the one in the terminal beside, or a new session.
import { panes, spaces, agents, shared, exec } from "herdr";
import { sessionArgs } from "./agent-args.js";

const WAIT_MS = 10000;

// The terminal pane of the active tab (clicking this panel does not move pane focus).
function beside() {
  const p = panes().find((x) => x.focused && x.terminal && !x.mod);
  if (!p) return null;
  const space = spaces().find((s) => s.active);
  return { terminal: p.terminal, space: space?.id, cwd: p.cwd || space?.folder, program: p.program?.key, label: p.name || p.program?.name || "terminal" };
}

export function chatTarget() { return beside()?.label ?? null; }

async function type(terminal, text, enter) {
  const r = await exec("hc", ["send", terminal, text]);
  if (r.code !== 0) throw new Error((r.stderr || r.stdout || "hc send failed").trim());
  if (enter) await exec("hc", ["keys", terminal, "enter"]);
}

export async function sendToChat(prompt) {
  const b = beside();
  if (!b) throw new Error("No terminal beside");
  await type(b.terminal, prompt, true);
}

export async function newSession(prompt, sleep) {
  const b = beside(), space = spaces().find((s) => s.active);
  const known = (shared("new-menu.agents") ?? {})[space?.machine ?? ""] ?? [];
  const { agent, ...args } = sessionArgs(b && { ...b, program: b.program }, known);
  const r = await exec("herdr-app", ["do", "tab.new", JSON.stringify({ ...args, focus: true })]);
  const terminal = r.code === 0 ? JSON.parse(r.stdout).terminal : null;
  if (!terminal) throw new Error((r.stderr || r.stdout || "tab.new failed").trim());
  // An agent takes a moment to start: wait until it reports a status before typing.
  if (agent) {
    for (let t = 0; t < WAIT_MS && !agents().some((a) => a.address?.endsWith(terminal) || a.pane === terminal); t += 300) await sleep(300);
  }
  await type(terminal, prompt, agent);
}
