// What a new session on a task starts: the agent beside (same space and folder), else a shell.
// beside: { space, cwd, program } (program: Herdr's program key or name), known: the launcher's agents.
export function sessionArgs(beside, known) {
  const where = beside ? { space: beside.space, folder: beside.cwd } : {};
  const p = (beside?.program ?? "").toLowerCase();
  const a = p && known.find((k) => k.installed !== false && (k.key.toLowerCase() === p || k.name.toLowerCase() === p));
  return a ? { ...where, name: a.name, argv: a.run, agent: true } : { ...where, agent: false };
}

// agents() addresses are `t7`, or `machine/t7` for another machine.
export function sameTerminal(address, terminal) {
  return Boolean(address) && (address === terminal || address.endsWith(`/${terminal}`));
}
