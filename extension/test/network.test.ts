import { test, expect } from "bun:test";
import { redactUrl } from "../src/lib/redact-url";
import { createNetworkLog, statusProblem, type NetEvent } from "../src/lib/network";

const ev = (over: Partial<NetEvent>): NetEvent => ({ requestId: "1", tabId: 1, url: "https://a.test/", method: "GET", type: "xmlhttprequest", timeStamp: 1000, ...over });

test("URL redaction table", () => {
  const table: [string, string][] = [
    ["https://api.test/v1?id=1&token=secret", "https://api.test/v1?id=1&token=[redacted]"],
    ["https://api.test/v1?API_KEY=abc&page=2", "https://api.test/v1?API_KEY=[redacted]&page=2"],
    ["https://api.test/v1?%74oken=abc", "https://api.test/v1?%74oken=[redacted]"],
    ["https://user:pw@api.test/x", "https://api.test/x"],
    ["https://app.test/cb#access_token=abc&type=bearer", "https://app.test/cb#access_token=[redacted]&type=bearer"],
    ["https://app.test/#/inbox", "https://app.test/#/inbox"],
    ["https://app.test/p/eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig/x", "https://app.test/p/[redacted]/x"],
    ["https://app.test/s?q=hello+world&lang=en", "https://app.test/s?q=hello+world&lang=en"],
    ["https://app.test/s?flag&sid=9", "https://app.test/s?flag&sid=[redacted]"],
    ["data:text/plain;base64,QUJD", "data: (27 chars)"],
    ["blob:https://a.test/uuid", "blob: (24 chars)"],
  ];
  for (const [input, want] of table) expect(redactUrl(input)).toBe(want);
});

test("unparseable and very long URLs are still redacted and clipped", () => {
  expect(redactUrl("not a url token=abc")).toBe("not a url token=[redacted]");
  expect(redactUrl(`https://a.test/${"x".repeat(3000)}`).length).toBe(2000);
});

test("the ring keeps 500 entries per tab and counts the dropped", () => {
  const log = createNetworkLog();
  for (let i = 0; i < 520; i++) log.before(ev({ requestId: String(i), url: `https://a.test/${i}` }));
  const out = log.read(1, "https://a.test/", { limit: 500 });
  expect(out.split("\n").length).toBe(501);
  expect(out).toContain("20 dropped");
  expect(out).not.toContain("a.test/19 ");
  expect(out).toContain("a.test/519");
});

test("a main-frame request resets the tab, but a redirect hop keeps its earlier hops", () => {
  const log = createNetworkLog();
  log.before(ev({ requestId: "a", url: "https://old.test/" }));
  log.before(ev({ requestId: "m", type: "main_frame", url: "https://a.test/" }));
  log.redirect(ev({ requestId: "m", type: "main_frame", statusCode: 302, redirectUrl: "https://b.test/", timeStamp: 1010 }));
  log.before(ev({ requestId: "m", type: "main_frame", url: "https://b.test/", timeStamp: 1011 }));
  const out = log.read(1, "u", {});
  expect(out).not.toContain("old.test");
  expect(out).toContain("302 document 10ms https://a.test/ → https://b.test/");
  expect(out).toContain("https://b.test/");
});

test("completed, failed, cached and pending requests are shown", () => {
  const log = createNetworkLog();
  log.before(ev({ requestId: "1", url: "https://a.test/ok" }));
  log.complete(ev({ requestId: "1", statusCode: 200, timeStamp: 1084 }));
  log.before(ev({ requestId: "2", url: "https://a.test/dead", method: "POST" }));
  log.error(ev({ requestId: "2", error: "NS_ERROR_CONNECTION_REFUSED", timeStamp: 1005 }));
  log.before(ev({ requestId: "3", url: "https://a.test/c.js", type: "script" }));
  log.complete(ev({ requestId: "3", statusCode: 200, fromCache: true, timeStamp: 1001 }));
  log.before(ev({ requestId: "4", url: "https://a.test/slow" }));
  const out = log.read(1, "u", {});
  expect(out).toMatch(/GET 200 xhr 84ms https:\/\/a\.test\/ok/);
  expect(out).toMatch(/POST failed NS_ERROR_CONNECTION_REFUSED xhr 5ms/);
  expect(out).toMatch(/GET 200 script 1ms \(cache\)/);
  expect(out).toMatch(/GET pending xhr https:\/\/a\.test\/slow/);
});

test("filters: substring, type, method, status, limit", () => {
  const log = createNetworkLog();
  log.before(ev({ requestId: "1", url: "https://a.test/api?token=x" }));
  log.complete(ev({ requestId: "1", statusCode: 404 }));
  log.before(ev({ requestId: "2", url: "https://a.test/img.png", type: "image", method: "POST" }));
  log.complete(ev({ requestId: "2", statusCode: 200 }));
  log.before(ev({ requestId: "3", url: "https://a.test/font", type: "font" }));
  const lines = (q: object): number => log.read(1, "u", q).split("\n").length - 1;
  expect(lines({ url_contains: "API" })).toBe(1);
  expect(log.read(1, "u", { url_contains: "secret" })).toContain("No matching");
  expect(lines({ url_contains: "token=[redacted]" })).toBe(1);
  expect(lines({ type: "image" })).toBe(1);
  expect(lines({ type: "other" })).toBe(1);
  expect(lines({ method: "post" })).toBe(1);
  expect(lines({ status: "4xx" })).toBe(1);
  expect(lines({ status: "200" })).toBe(1);
  expect(lines({ limit: 2 })).toBe(2);
  expect(statusProblem("4xx")).toBe("");
  expect(statusProblem("nope")).not.toBe("");
});

test("tab ids below zero are ignored; remove and clear forget a tab", () => {
  const log = createNetworkLog();
  log.before(ev({ tabId: -1 }));
  expect(log.read(-1, "u", {})).toContain("No matching");
  log.before(ev({}));
  log.clear(1);
  expect(log.read(1, "u", {})).toContain("No matching");
  log.before(ev({}));
  log.remove(1);
  expect(log.read(1, "u", {})).not.toContain("captured since");
});
