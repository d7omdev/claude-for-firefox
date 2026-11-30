"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { normalizeWebUrl, sameMajorMinor } = require("../lib/util");
const { checkArgs, TOOL_MAP } = require("../lib/tools");

test("normalizeWebUrl accepts web addresses", () => {
  assert.strictEqual(normalizeWebUrl("https://example.com"), "https://example.com/");
  assert.strictEqual(normalizeWebUrl("example.com/a b".replace(" ", "%20")), "https://example.com/a%20b");
  assert.strictEqual(normalizeWebUrl("localhost:3000/x"), "https://localhost:3000/x");
  assert.strictEqual(normalizeWebUrl("http://127.0.0.1:8080"), "http://127.0.0.1:8080/");
});

test("normalizeWebUrl refuses everything else", () => {
  for (const bad of [
    "", "file:///etc/passwd", "javascript:alert(1)", "data:text/html,x", "moz-extension://abc/x.html",
    "view-source:https://a.com", "calculator:", "//evil.com", "C:\\Windows", "https://user:pw@a.com",
    "https://a.com/ x", "vscode://open",
  ]) assert.strictEqual(normalizeWebUrl(bad), null, bad);
});

test("sameMajorMinor compares only major.minor", () => {
  assert.ok(sameMajorMinor("1.2.0", "1.2.9"));
  assert.ok(!sameMajorMinor("1.2.0", "1.3.0"));
  assert.ok(!sameMajorMinor("2.2.0", "1.2.0"));
  assert.ok(!sameMajorMinor("unknown", "1.2.0"));
});

test("checkArgs validates tool arguments", () => {
  assert.strictEqual(checkArgs(TOOL_MAP.get("tab_open"), { url: "a.com" }), "");
  assert.match(checkArgs(TOOL_MAP.get("tab_open"), {}), /required/);
  assert.match(checkArgs(TOOL_MAP.get("click"), {}), /ref/);
  assert.match(checkArgs(TOOL_MAP.get("wait"), { seconds: 99 }), /at most/);
});
