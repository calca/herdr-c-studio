// Opens a URL in the default browser, reusing a tab already on the same site (Kanzo's board) instead of
// adding one more. Twin: c-studio-tasks/open-tab.js — keep both the same (mods can't import each other).

const CHROMIUM = ["com.google.chrome", "com.google.chrome.dev", "com.google.chrome.beta", "com.google.chrome.canary",
  "com.microsoft.edgemac", "com.brave.browser", "company.thebrowser.browser", "com.vivaldi.vivaldi"];
const SAFARI = ["com.apple.safari", "com.apple.safaritechnologypreview"];

// The https handler's bundle id from `defaults read …launchservices.secure LSHandlers`, lowercased.
export const defaultBrowser = (text) => {
  for (const block of String(text ?? "").split(/\}\s*,/)) {
    if (!/LSHandlerURLScheme\s*=\s*https;/.test(block)) continue;
    // The nested LSHandlerPreferredVersions has its own RoleAll = "-".
    const ids = [...block.matchAll(/LSHandlerRoleAll\s*=\s*"?([\w.-]+)"?;/g)].map((m) => m[1]).filter((x) => x !== "-");
    return ids.at(-1)?.toLowerCase() ?? null;
  }
  return null;
};

const q = (s) => `"${String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

// AppleScript that points the first tab starting with `base` at `url` and brings it forward; "none" when
// there is no such tab or the browser isn't running (it is never launched here). Null for other browsers.
export const reuseScript = (bundle, url, base) => {
  const id = String(bundle ?? "").toLowerCase();
  const safari = SAFARI.includes(id);
  if (!safari && !CHROMIUM.includes(id)) return null;
  const pick = safari ? "set current tab of w to t" : "set active tab index of w to i";
  return [
    `if application id ${q(id)} is not running then return "none"`,
    `tell application id ${q(id)}`,
    "  repeat with w in windows",
    "    set i to 0",
    "    repeat with t in tabs of w",
    "      set i to i + 1",
    `      if URL of t starts with ${q(base)} then`,
    `        set URL of t to ${q(url)}`,
    `        ${pick}`,
    "        set index of w to 1",
    "        activate",
    '        return "reused"',
    "      end if",
    "    end repeat",
    "  end repeat",
    "end tell",
    'return "none"',
  ].join("\n");
};

export const originOf = (url) => /^[a-z][\w+.-]*:\/\/[^/?#]+/i.exec(String(url))?.[0] ?? String(url);

let browser;
export async function openReusingTab(exec, url) {
  try {
    if (browser === undefined) {
      const r = await exec("defaults", ["read", "com.apple.LaunchServices/com.apple.launchservices.secure", "LSHandlers"]);
      browser = r.code === 0 ? defaultBrowser(r.stdout) : null;
    }
    const script = reuseScript(browser, url, originOf(url));
    if (script) {
      const r = await exec("osascript", ["-e", script]);
      if (r.code === 0 && String(r.stdout).trim() === "reused") return;
    }
  } catch {}
  await exec("open", [url]).catch(() => {});
}
