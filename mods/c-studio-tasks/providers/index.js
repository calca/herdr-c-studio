// Task board providers. A new one: providers/<name>.js exporting create(settings, deps),
// a line here, and an entry in providers.json.
import * as kanzo from "./kanzo.js";

export const PROVIDERS = { kanzo };

export function pickProvider(saved, config) {
  const ok = Object.keys(config ?? {}).filter((k) => k in PROVIDERS);
  return ok.includes(saved) ? saved : ok[0] ?? null;
}
