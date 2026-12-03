// The last answer an agent printed, read back from its screen text (`hc read`).
// Only the formats we know: Copilot CLI and Claude Code. Anything else returns null.

const RULE = /[▄▀▔─━]{4}/;
const ITEM = /^\s*([•\-*]|\d+\.)\s/;

export function lastAnswer(text, program) {
  const lines = String(text ?? "").split("\n").map((l) => l.replace(/\s*[┃│]\s*$/, "").trimEnd());
  const block = program === "copilot" ? copilot(lines) : program === "claude-code" ? claude(lines) : null;
  if (!block) return null;
  // Lines wrapped by the terminal are about as wide as the widest text on screen (give or take a column).
  const width = Math.max(0, ...lines.filter((l) => /\p{L}/u.test(l) && !RULE.test(l)).map((l) => l.length));
  return unwrap(block, width);
}

// After the last tool (●), thought (❯) or message box; the footer and the input box close the screen.
function copilot(lines) {
  let end = lines.length;
  for (let i = lines.length - 1; i >= 0; i--) if (/^\s*╻?▄{8,}/.test(lines[i])) { end = i; break; }
  const body = lines.slice(0, end);
  while (body.length && !body.at(-1).trim()) body.pop();
  body.pop();
  let mark = -1;
  for (let i = body.length - 1; i >= 0; i--) if (/^\s?[●❯]\s/.test(body[i]) || /▀{8,}/.test(body[i])) { mark = i; break; }
  if (mark < 0) return null;
  const tool = /^\s?●/.test(body[mark]);
  let from = mark + 1;
  while (from < body.length && (!body[from].trim() || (tool && /^\s{3}/.test(body[from])))) from++;
  return trim(body.slice(from));
}

// The last ⏺ block that isn't a tool call, before the turn's closing ✻ line.
function claude(lines) {
  let end = lines.length;
  for (let i = lines.length - 1; i >= 0; i--) if (lines[i].startsWith("✻ ")) { end = i; break; }
  let at = -1;
  for (let i = end - 1; i >= 0; i--) if (lines[i].startsWith("⏺ ") && !/^⏺ [\w.-]+\(/.test(lines[i])) { at = i; break; }
  if (at < 0) return null;
  const block = ["  " + lines[at].slice(2)];
  for (let i = at + 1; i < end && (!lines[i] || (lines[i].startsWith("  ") && !lines[i].startsWith("  ⎿"))); i++) block.push(lines[i]);
  return trim(block);
}

function trim(block) {
  while (block.length && !block[0].trim()) block.shift();
  while (block.length && !block.at(-1).trim()) block.pop();
  return block.length ? block : null;
}

function unwrap(block, width) {
  const indent = Math.min(...block.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length));
  const out = [];
  let prev = null;
  for (const raw of block) {
    const word = raw.trim().split(/\s/)[0];
    if (prev && prev.trim() && raw.trim() && !ITEM.test(raw) && prev.length + 1 + word.length >= width) out[out.length - 1] += " " + raw.trim();
    else out.push(raw.trim() ? raw.slice(indent) : "");
    prev = raw;
  }
  return out.join("\n");
}
