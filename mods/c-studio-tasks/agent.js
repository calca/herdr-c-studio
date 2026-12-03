// Hands a task's prompt to an agent: the one in the terminal beside, or a new session.
// Chat pastes it as a draft you send yourself; a new session gets it sent (`hc send`
// pastes and presses Enter). Only agents get a prompt: a shell would run it.
import { panes, spaces, agents, shared, exec, run } from "herdr";
import { sessionArgs, sameTerminal } from "./agent-args.js";

const WAIT_MS = 10000;

const isAgent = (terminal) => agents().some((a) => sameTerminal(a.address, terminal));

// The terminal pane of the active tab (clicking this panel does not move pane focus).
function beside() {
  const p = panes().find((x) => x.focused && x.terminal && !x.mod);
  if (!p) return null;
  const space = spaces().find((s) => s.active);
  return { terminal: p.terminal, space: space?.id, cwd: p.cwd || space?.folder, program: p.program?.key, label: p.name || p.program?.name || "terminal" };
}

// The agent beside, by name, or null when there is none (a shell does not count).
export function chatTarget() {
  const b = beside();
  return b && isAgent(b.terminal) ? b.label : null;
}

async function send(terminal, text) {
  const r = await exec("hc", ["send", terminal, text]);
  if (r.code !== 0) throw new Error((r.stderr || r.stdout || "hc send failed").trim());
}

const pbcopy = (text) => exec("sh", ["-c", 'printf %s "$1" | pbcopy', "sh", text]);

// hc has no paste without Enter: the prompt goes through the clipboard, which is put back after.
export async function sendToChat(prompt, sleep) {
  const b = beside();
  if (!b || !isAgent(b.terminal)) throw new Error("No agent beside");
  const before = await exec("pbpaste", []);
  await pbcopy(prompt);
  run("pane.focus", { terminal: b.terminal });
  run("terminal.paste");
  await sleep(500);
  if (before.code === 0) await pbcopy(before.stdout);
}

// Returns false when it opened a plain terminal (nothing typed).
export async function newSession(prompt, sleep) {
  const b = beside(), space = spaces().find((s) => s.active);
  const known = (shared("new-menu.agents") ?? {})[space?.machine ?? ""] ?? [];
  const { agent, ...args } = sessionArgs(b, known);
  const r = await exec("herdr-app", ["do", "tab.new", JSON.stringify({ ...args, focus: true })]);
  const terminal = r.code === 0 ? JSON.parse(r.stdout).terminal : null;
  if (!terminal) throw new Error((r.stderr || r.stdout || "tab.new failed").trim());
  if (!agent) return false;
  // An agent takes a moment to start: wait until it reports before typing.
  for (let t = 0; t < WAIT_MS && !isAgent(terminal); t += 300) await sleep(300);
  if (!isAgent(terminal)) throw new Error("The agent did not start in 10 s");
  await send(terminal, prompt);
  return true;
}
