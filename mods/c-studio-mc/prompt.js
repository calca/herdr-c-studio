// Reads an agent's permission menu off its screen (`hc read`): the question, the numbered
// options and the one marked as selected. Plain JS so node --test can check it.

const OPTION = /^(\s*(?:([❯›>▶])\s*)?(\d+)\.\s+)(.*\S)\s*$/;
const RULE = /^[\s─━═╭╮╰╯┌┐└┘▔▁-]*$/;
const HINT = /\b(esc|enter|tab)\b/i;

const clean = (l) => l.replace(/^\s*[│┃]/, "").replace(/[│┃]\s*$/, "").replace(/\s+$/, "");
const indent = (l) => l.length - l.trimStart().length;

export function parsePrompt(text) {
  const lines = (text ?? "").split("\n").map(clean);
  let i = lines.length - 1;
  while (i >= 0 && !OPTION.test(lines[i]) && (RULE.test(lines[i]) || (HINT.test(lines[i]) && lines[i].trim().length < 80))) i--;

  const options = [], nums = [];
  let selected = -1, pending = [];
  for (; i >= 0; i--) {
    const l = lines[i], m = l.match(OPTION);
    if (m) {
      // Wrapped option text sits under the option's own text.
      if (pending.some((p) => indent(p) < m[1].length)) return null;
      pending = [];
      options.unshift(m[4]);
      nums.unshift(Number(m[3]));
      if (m[2]) selected = options.length; // counted from the bottom, fixed below
      if (Number(m[3]) !== 1) continue;
      i--;
      break;
    }
    // Claude's questions put a rule before their last options ("Chat about this").
    if (RULE.test(l) && options.length && !pending.length && OPTION.test(lines[i - 1] ?? "")) continue;
    if (RULE.test(l)) return null;
    pending.push(l);
  }
  if (!options.length || selected < 0 || pending.length || nums.some((n, k) => n !== k + 1)) return null;

  let question = "";
  for (; i >= 0; i--) if (!RULE.test(lines[i])) { question = lines[i].trim(); break; }
  return { question, options, selected: options.length - selected };
}

// Arrow keys from the marked option to the chosen one, then enter: works in every arrow menu.
export function keysFor(prompt, index) {
  const d = index - prompt.selected;
  return [...Array(Math.abs(d)).fill(d > 0 ? "down" : "up"), "enter"];
}
