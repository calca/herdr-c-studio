import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultBrowser, reuseScript, originOf } from "../open-tab.js";

const LS = `(
    { LSHandlerContentType = "public.html"; LSHandlerRoleAll = "com.apple.safari"; },
    { LSHandlerPreferredVersions = { LSHandlerRoleAll = "-"; }; LSHandlerRoleAll = "com.google.chrome.dev"; LSHandlerURLScheme = https; },
)`;

test("the https handler is the default browser", () => {
  assert.equal(defaultBrowser(LS), "com.google.chrome.dev");
  assert.equal(defaultBrowser(""), null);
});

test("a tab is reused only in browsers we can script, without launching them", () => {
  const s = reuseScript("com.google.chrome.dev", "http://localhost:4242/#p/3", "http://localhost:4242");
  assert.match(s, /is not running then return "none"/);
  assert.match(s, /starts with "http:\/\/localhost:4242"/);
  assert.match(s, /set active tab index of w to i/);
  assert.match(reuseScript("com.apple.Safari", "u", "b"), /set current tab of w to t/);
  assert.equal(reuseScript("org.mozilla.firefox", "u", "b"), null);
});

test("origin of a board url", () => {
  assert.equal(originOf("http://localhost:4242/#demo/12"), "http://localhost:4242");
});
