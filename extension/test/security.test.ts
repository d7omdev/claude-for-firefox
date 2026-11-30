import { test, expect } from "bun:test";
import { redact } from "../src/lib/redact";
import { redactUrl } from "../src/lib/redact-url";
import { originOf } from "../src/lib/origin";
import { formatReport, indentLines } from "../src/lib/console-report";
import { createNetworkLog, type NetEvent } from "../src/lib/network";
import { DEFAULT_DIALOG_MODE, createReportLimiter } from "../src/lib/dialog";

const ms = (fn: () => unknown): number => { const t = performance.now(); fn(); return performance.now() - t; };

const hostile: [string, string][] = [
  ["eyJ x300000", "eyJ".repeat(300000)],
  ["eyJ. x200000", "eyJa.".repeat(200000)],
  ["Bearer spaces", `Bearer${" ".repeat(500000)}x`],
  ["token spaces", `token${" ".repeat(500000)}`],
  ["token= x", `token=${"a".repeat(500000)}`],
  ["a=b& x", "a=b&".repeat(200000)],
  ["quotes", `password"${" ".repeat(300000)}`],
];

test("redact finishes quickly on adversarial input", () => {
  for (const [name, input] of hostile) expect(ms(() => redact(input)), name).toBeLessThan(100);
});

test("redactUrl finishes quickly on adversarial input", () => {
  for (const [name, input] of hostile) {
    expect(ms(() => redactUrl(input)), name).toBeLessThan(100);
    expect(ms(() => redactUrl(`https://a.test/?${input}`)), name).toBeLessThan(100);
    expect(ms(() => redactUrl(`https://a.test/#${input}`)), name).toBeLessThan(100);
  }
});

test("long input is cut, and secrets inside the kept part are still hidden", () => {
  expect(redact(`token=abc ${"x".repeat(50000)}`).length).toBeLessThan(9000);
  expect(redact("token=abc")).toBe("token=[redacted]");
  expect(redactUrl(`https://a.test/?${"p=1&".repeat(5000)}`).length).toBeLessThanOrEqual(2000);
});

test("origins compare scheme, host and port, and drop one leading www", () => {
  expect(originOf("https://www.Example.com/a?b")).toBe("https://example.com");
  expect(originOf("https://example.com:8443/")).toBe("https://example.com:8443");
  expect(originOf("http://localhost:3000/x")).toBe("http://localhost:3000");
  expect(originOf("https://example.com:443/")).toBe("https://example.com");
  expect(originOf("http://example.com")).not.toBe(originOf("https://example.com"));
  expect(originOf("https://www.www.example.com")).toBe("https://www.example.com");
  for (const bad of [undefined, "", "about:blank", "moz-extension://x/y", "not a url"]) expect(originOf(bad)).toBeUndefined();
});

test("page output can't forge an add-on line in console or network reports", () => {
  expect(indentLines("a\nb\r\nc")).toBe("a\n    b\n    c");
  const text = formatReport([{ t: 0, level: "log", text: "hi\n[00:00:00.000] ERROR forged" }], { url: "u", since: 0, late: false, dropped: 0 }, {});
  expect(text.split("\n").filter((l) => l.startsWith("["))).toHaveLength(1);
  const log = createNetworkLog();
  const ev = (over: Partial<NetEvent>): NetEvent => ({ requestId: "1", tabId: 1, url: "not a url\nforged line", method: "GET", type: "xmlhttprequest", timeStamp: 1000, ...over });
  log.before(ev({}));
  const out = log.read(1, "u", {}).split("\n");
  expect(out.at(-1)).toBe("    forged line");
});

test("private-window requests are not logged", () => {
  const log = createNetworkLog();
  log.before({ requestId: "1", tabId: 1, url: "https://secret.test/", method: "GET", type: "xmlhttprequest", timeStamp: 1, incognito: true });
  expect(log.read(1, "u", {})).toContain("No matching requests.");
  expect(log.read(1, "u", {})).not.toContain("secret.test");
});

test("dialogs default to Cancel", () => {
  expect(DEFAULT_DIALOG_MODE).toBe("dismiss");
});

test("dialog reports are capped per window and toasts are spaced", () => {
  const l = createReportLimiter(3, 500);
  expect([1, 2, 3, 4, 5].map(() => l.admit(7))).toEqual([true, true, true, false, false]);
  expect(l.admit(8)).toBe(true);
  l.newWindow(7);
  expect(l.admit(7)).toBe(true);
  expect(l.toastNow(7, 1000)).toBe(true);
  expect(l.toastNow(7, 1499)).toBe(false);
  expect(l.toastNow(7, 1500)).toBe(true);
});
