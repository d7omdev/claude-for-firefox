import { expect, test } from "bun:test";
import { createApprovals } from "../src/lib/approval";
import { ACTING_ON_TAB, ASK_TTL_MS, DENY_COOLDOWN_MS, createPrompter, refusalFor } from "../src/lib/ask";

test("an approval holds on the same origin (www and paths ignored) and drops on another", () => {
  const a = createApprovals();
  a.grant(1, "https://www.example.com/a");
  expect(a.check(1, "https://example.com/b?x=1")).toBe(true);
  expect(a.check(1, "http://example.com/")).toBe(false);
  expect(a.has(1)).toBe(false);
  a.grant(1, "https://example.com");
  expect(a.check(1, "https://example.com:8443/")).toBe(false);
  expect(a.check(2, "https://example.com")).toBe(false);
});

test("a page-driven origin change drops the approval; same-origin changes keep it", () => {
  const a = createApprovals();
  a.grant(1, "https://a.test/");
  a.onUrl(1, "https://a.test/next");
  expect(a.has(1)).toBe(true);
  a.onUrl(1, "https://b.test/");
  expect(a.has(1)).toBe(false);
});

test("while Claude's own load is in flight redirects are followed, then the origin is fixed", () => {
  const a = createApprovals();
  a.grant(1, "about:blank", true);
  a.onUrl(1, "about:blank");
  a.onUrl(1, "https://a.test/");
  a.onUrl(1, "https://sso.test/");
  expect(a.check(1, "https://sso.test/")).toBe(true);
  a.settle(1, "https://sso.test/login");
  a.onUrl(1, "https://evil.test/");
  expect(a.has(1)).toBe(false);
});

test("a load that settles on a non-web page drops the approval; a later navigate can follow again", () => {
  const a = createApprovals();
  a.grant(1, undefined, true);
  a.settle(1, "about:neterror");
  expect(a.has(1)).toBe(false);
  a.grant(2, "https://a.test");
  a.follow(2);
  a.onUrl(2, "https://b.test");
  a.settle(2, "https://b.test");
  expect(a.check(2, "https://b.test/x")).toBe(true);
  a.revoke(2);
  expect(a.check(2, "https://b.test/x")).toBe(false);
});

test("an allow on a non-web page grants nothing", () => {
  const a = createApprovals();
  a.grant(1, "about:newtab");
  expect(a.has(1)).toBe(false);
});

function clock() {
  let t = 0;
  const timers: { at: number; fn: () => void; live: boolean }[] = [];
  return {
    now: () => t,
    schedule: (fn: () => void, ms: number) => { const e = { at: t + ms, fn, live: true }; timers.push(e); return () => { e.live = false; }; },
    advance(ms: number) { t += ms; for (const e of timers) if (e.live && e.at <= t) { e.live = false; e.fn(); } },
  };
}

test("concurrent requests for a tab share one prompt; allow answers them all", async () => {
  const c = clock();
  let changes = 0;
  const p = createPrompter({ ...c, onChange: () => { changes++; } });
  const first = p.request(5);
  const second = p.request(5);
  expect(p.pending()).toEqual([5]);
  expect(p.answer(5, true)).toBe(true);
  expect(await first).toBe("allow");
  expect(await second).toBe("allow");
  expect(p.pending()).toEqual([]);
  expect(p.answer(5, true)).toBe(false);
  expect(changes).toBe(2);
});

test("no answer in 60 s times out; an answer just before does not", async () => {
  const c = clock();
  const p = createPrompter(c);
  const slow = p.request(1);
  c.advance(ASK_TTL_MS - 1);
  expect(p.has(1)).toBe(true);
  c.advance(1);
  expect(await slow).toBe("timeout");
  const quick = p.request(2);
  c.advance(ASK_TTL_MS - 1);
  p.answer(2, true);
  c.advance(5);
  expect(await quick).toBe("allow");
});

test("don't allow is remembered briefly, then asks again", async () => {
  const c = clock();
  const p = createPrompter(c);
  const r = p.request(1);
  p.answer(1, false);
  expect(await r).toBe("deny");
  expect(await p.request(1)).toBe("deny");
  expect(p.has(1)).toBe(false);
  c.advance(DENY_COOLDOWN_MS);
  const again = p.request(1);
  expect(p.has(1)).toBe(true);
  p.answer(1, true);
  expect(await again).toBe("allow");
});

test("settleAll resolves every pending prompt (Stop)", async () => {
  const p = createPrompter(clock());
  const a = p.request(1);
  const b = p.request(2);
  p.settleAll("cancel");
  expect([await a, await b]).toEqual(["cancel", "cancel"]);
});

test("refusal texts and the acting command list", () => {
  expect(refusalFor("deny", "My  bank\n")).toBe("The user didn't allow Claude to use this tab (My bank). Ask them, or open a new tab with tab_open.");
  expect(refusalFor("timeout", "")).toContain("didn't answer in time");
  for (const c of ["click", "navigate", "tab_close", "file_upload"]) expect(ACTING_ON_TAB.has(c)).toBe(true);
  for (const c of ["read_page", "screenshot", "tab_open", "tab_select", "tabs_list"]) expect(ACTING_ON_TAB.has(c)).toBe(false);
});
