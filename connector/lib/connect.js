"use strict";
const { codes } = require("./config");
const { CODE_PATTERN, sleep } = require("./util");
const { NOT_CONNECTED, NEED_CODE_FORMAT } = require("./messages");
const { primaryAccepts } = require("./relay");
const { textResult, errorResult } = require("./results");

const WAIT_MS = 15000;
const SAVED = "The new code is saved, so it won't be needed again.";

async function openTabCount(link) {
  try {
    const t = await link.forward("tabs_list", {});
    return Array.isArray(t) ? t.length : "some";
  } catch {
    return null;
  }
}

async function waitForTabs(link, startedAt, limitMs, pauseMs) {
  while (Date.now() - startedAt < limitMs) {
    const n = await openTabCount(link);
    if (n !== null) return n;
    await sleep(pauseMs);
  }
  return null;
}

async function connectFirefox(link, rawCode) {
  const code = String(rawCode).trim();
  if (!CODE_PATTERN.test(code)) return errorResult(NEED_CODE_FORMAT);
  const hadCode = !!codes.token;
  const started = Date.now();

  if (code === codes.token) {
    const n = await waitForTabs(link, started, WAIT_MS, 1000);
    if (n !== null) return textResult(`That's already the code in use, and Firefox is connected (${n} tabs open).`);
    return errorResult(`That's already the code in use, but Firefox isn't connected. ${NOT_CONNECTED}`);
  }

  if (!link.server && !link.upstream) link.scheduleRetry(0);
  while (Date.now() - started < WAIT_MS) {
    if (link.server) {
      // Primary: accept logins with the new code too; commitPending() saves it when the add-on uses it.
      codes.pending = code;
      if (codes.token === code) {
        const n = await openTabCount(link);
        if (n !== null) return textResult(`Connected to Firefox (${n} tabs open). ${SAVED}`);
      }
    } else if (await primaryAccepts(code)) {
      return adoptAsRelay(link, code, started);
    }
    await sleep(500);
  }
  if (hadCode) {
    if (codes.pending === code) codes.pending = "";
    return errorResult(
      "Firefox didn't connect with that code, so your previous code is still in use and nothing was changed. " +
        "Check that Firefox is open and the Claude for Firefox icon in the toolbar shows a green ON. " +
        "Then click the icon, open Options, click 'Copy' next to the connection code, and paste it again.",
    );
  }
  return errorResult(
    "Firefox hasn't connected with that code yet, so it isn't saved. If Firefox connects with it in the next few " +
      "minutes, it will be saved automatically. Check that Firefox is open and the Claude for Firefox icon shows a green ON.",
  );
}

async function adoptAsRelay(link, code, started) {
  codes.adopt(code);
  if (link.upstream) { try { link.upstream.close(1000); } catch {} }
  const n = await waitForTabs(link, started, 20000, 500);
  if (n !== null) return textResult(`Connected to Firefox (${n} tabs open). ${SAVED}`);
  return errorResult("The code was accepted and saved, but Firefox hasn't answered yet. Wait a few seconds and try again.");
}

module.exports = { connectFirefox };
