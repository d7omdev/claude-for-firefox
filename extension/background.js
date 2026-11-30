/* Claude for Firefox: background page. Talks to the local helper through native messaging and runs its commands. */
"use strict";

const HOST_NAME = "claude_for_firefox";
const AUDIT_MAX = 300;
const BACKOFF_MAX = 30000;
const STABLE_MS = 2000;

let enabled = true;
let port = null;
let connected = false;
let backoff = 1000;
let reconnectTimer = null;
let problem = ""; // "" | "missing" | "lost" | "failed"
let lastError = "";

// ---------------- badge / status ----------------
function setBadge() {
  let text, color;
  if (!enabled) { text = "OFF"; color = "#808080"; }
  else if (connected) { text = "ON"; color = "#1a9c3a"; }
  else { text = "…"; color = "#c98a00"; }
  browser.browserAction.setBadgeText({ text });
  browser.browserAction.setBadgeBackgroundColor({ color });
}

function status() {
  return { enabled, connected, problem, lastError };
}

// ---------------- connection ----------------
function disconnect() {
  clearTimeout(reconnectTimer);
  reconnectTimer = null;
  if (port) {
    const p = port;
    port = null;
    p.onMessage.removeListener(onHostMessage);
    p.onDisconnect.removeListener(onHostGone);
    try { p.disconnect(); } catch (e) { /* ignore */ }
  }
  connected = false;
  setBadge();
}

function scheduleReconnect() {
  clearTimeout(reconnectTimer);
  if (!enabled) return;
  reconnectTimer = setTimeout(connect, backoff);
  backoff = Math.min(backoff * 2, BACKOFF_MAX);
}

// Only plain web addresses may be opened (the bridge checks this too). Other schemes such as calculator:,
// ms-settings:, search-ms:, vscode:, file:, view-source:, moz-extension:, data: or javascript: could hand off to
// other programs or privileged pages, and Firefox would ask the user to allow it.
function webUrlOrThrow(input) {
  const s = String(input || "").trim();
  const refuse = () => { throw new Error("Only http(s) URLs are allowed. Other kinds of links (apps, files, browser pages) can't be opened."); };
  if (!s || s.includes("\\") || s.startsWith("//") || /[\u0000- \u007f]/.test(s)) refuse();
  let candidate = s;
  if (!/^https?:\/\//i.test(s)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[a-z0-9.-]+:\d+(\/|$)/i.test(s)) refuse();
    candidate = `https://${s}`;
  }
  let u;
  try { u = new URL(candidate); } catch (e) { refuse(); }
  if ((u.protocol !== "http:" && u.protocol !== "https:") || u.username || u.password) refuse();
  return u.href;
}

let connectedAt = 0;

function connect() {
  clearTimeout(reconnectTimer);
  reconnectTimer = null;
  if (!enabled) { setBadge(); return; }
  if (port) return;
  let p;
  try {
    p = browser.runtime.connectNative(HOST_NAME);
  } catch (e) {
    problem = "failed";
    lastError = String(e.message || e);
    setBadge();
    scheduleReconnect();
    return;
  }
  port = p;
  p.onMessage.addListener(onHostMessage);
  p.onDisconnect.addListener(onHostGone);
  p.postMessage({ type: "hello", version: browser.runtime.getManifest().version });
}

function onHostMessage(msg) {
  if (msg && msg.type === "ready") {
    connected = true;
    connectedAt = Date.now();
    backoff = 1000;
    problem = "";
    lastError = "";
    setBadge();
    return;
  }
  if (msg && msg.id != null && typeof msg.cmd === "string") handleRequest(msg);
}

function onHostGone(p) {
  if (port !== p) return;
  const detail = (p.error && p.error.message) || (browser.runtime.lastError && browser.runtime.lastError.message) || "";
  const wasStable = connected && Date.now() - connectedAt >= STABLE_MS;
  port = null;
  connected = false;
  if (/no such native application|not found|not allowed|doesn't exist|does not exist/i.test(detail)) problem = "missing";
  else if (wasStable) problem = "lost";
  else problem = "failed";
  lastError = detail;
  setBadge();
  scheduleReconnect();
}

async function loadSettings() {
  const st = await browser.storage.local.get("enabled");
  enabled = st.enabled !== undefined ? !!st.enabled : true;
  browser.storage.local.remove(["token", "port"]).catch(() => {});
}

browser.storage.onChanged.addListener(async (changes, area) => {
  if (area !== "local" || !("enabled" in changes)) return;
  await loadSettings();
  disconnect();
  backoff = 1000;
  if (enabled) connect();
});

// ---------------- audit log ----------------
let auditChain = Promise.resolve();
function audit(entry) {
  auditChain = auditChain.then(async () => {
    const { audit: list = [] } = await browser.storage.local.get("audit");
    list.push(entry);
    if (list.length > AUDIT_MAX) list.splice(0, list.length - AUDIT_MAX);
    await browser.storage.local.set({ audit: list });
  }).catch(() => {});
}

// ---------------- helpers ----------------
function isPrivileged(url) {
  if (!url) return true;
  if (/^(about|moz-extension|view-source|chrome|resource|jar|data):/i.test(url)) return true;
  try {
    const h = new URL(url).hostname;
    if (h === "addons.mozilla.org" || h === "accounts-static.cdn.mozilla.net" || h === "support.mozilla.org") return true;
  } catch (e) { return true; }
  return false;
}

async function resolveTab(tabId) {
  if (tabId != null) return browser.tabs.get(tabId);
  let [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab) [tab] = await browser.tabs.query({ active: true });
  if (!tab) throw new Error("No active tab found.");
  return tab;
}

function waitForComplete(tabId, timeoutMs = 15000, sawLoadingInitially = false) {
  return new Promise((resolve) => {
    let sawLoading = sawLoadingInitially;
    const done = (timedOut) => {
      clearTimeout(timer);
      clearInterval(poll);
      browser.tabs.onUpdated.removeListener(onUpd);
      resolve(timedOut);
    };
    const onUpd = (id, info) => {
      if (id !== tabId) return;
      if (info.status === "loading") sawLoading = true;
      if (info.status === "complete" && sawLoading) done(false);
    };
    browser.tabs.onUpdated.addListener(onUpd);
    // Fallback poll: catches fast loads and same-document navigations.
    const started = Date.now();
    const poll = setInterval(async () => {
      try {
        const t = await browser.tabs.get(tabId);
        if (t.status === "loading") sawLoading = true;
        if (t.status === "complete" && (sawLoading || Date.now() - started > 1500)) done(false);
      } catch (e) { done(false); }
    }, 250);
    const timer = setTimeout(() => done(true), timeoutMs);
  });
}

async function pageTab(tabId) {
  const tab = await resolveTab(tabId);
  if (isPrivileged(tab.url)) throw new Error(`Refusing to act on privileged page: ${tab.url}`);
  return tab;
}

async function ensureContent(tab) {
  const [loaded] = await browser.tabs.executeScript(tab.id, { code: "!!window.__claudeBridgeLoaded", runAt: "document_start" })
    .catch((e) => { throw new Error(`Cannot access this page (${tab.url}): ${e.message}`); });
  if (loaded) return;
  await browser.tabs.executeScript(tab.id, { file: "overlay.js", runAt: "document_idle" });
  await browser.tabs.executeScript(tab.id, { file: "content.js", runAt: "document_idle" });
}

async function content(tabId, cmd, args) {
  const tab = await pageTab(tabId);
  await ensureContent(tab);
  const res = await browser.tabs.sendMessage(tab.id, { __claude: true, cmd, args }, { frameId: 0 });
  if (!res) throw new Error("No response from page.");
  if (!res.ok) throw new Error(res.error);
  return { tab, result: res.result };
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1]);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------- commands ----------------
const commands = {
  async tabs_list() {
    const tabs = await browser.tabs.query({});
    return tabs.map((t) => ({ tabId: t.id, title: t.title, url: t.url, active: t.active, windowId: t.windowId }));
  },

  async tab_open({ url }) {
    const safe = webUrlOrThrow(url);
    const t = await browser.tabs.create({ url: safe, active: true });
    await browser.windows.update(t.windowId, { focused: true }).catch(() => {});
    const timedOut = await waitForComplete(t.id);
    const now = await browser.tabs.get(t.id);
    return { tabId: t.id, url: now.url, title: now.title, ...(timedOut ? { note: "load not complete after 15 s" } : {}) };
  },

  async tab_select({ tabId }) {
    const t = await browser.tabs.update(tabId, { active: true });
    await browser.windows.update(t.windowId, { focused: true }).catch(() => {});
    return { tabId: t.id, title: t.title, url: t.url };
  },

  async tab_close({ tabId }) {
    await browser.tabs.remove(tabId);
    return { closed: tabId };
  },

  async navigate({ url, tabId }) {
    const tab = await resolveTab(tabId);
    const target = String(url).trim();
    const wait = waitForComplete(tab.id);
    if (target === "back") await browser.tabs.goBack(tab.id);
    else if (target === "forward") await browser.tabs.goForward(tab.id);
    else await browser.tabs.update(tab.id, { url: webUrlOrThrow(target) });
    const timedOut = await wait;
    const now = await browser.tabs.get(tab.id);
    return { tabId: now.id, url: now.url, title: now.title, ...(timedOut ? { note: "load not complete after 15 s" } : {}) };
  },

  async screenshot({ tabId }) {
    let tab = await pageTab(tabId);
    if (!tab.active) {
      tab = await browser.tabs.update(tab.id, { active: true });
      await sleep(350);
    }
    await ensureContent(tab);
    const vp = await browser.tabs.sendMessage(tab.id, { __claude: true, cmd: "viewport", args: {} }, { frameId: 0 });
    if (!vp || !vp.ok) throw new Error((vp && vp.error) || "Could not read viewport size.");
    const { width, height } = vp.result;
    await sleep(60);
    const dataUrl = await browser.tabs.captureVisibleTab(tab.windowId, { format: "png" });
    const bmp = await createImageBitmap(await (await fetch(dataUrl)).blob());
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bmp, 0, 0, width, height);
    const data = await blobToBase64(await canvas.convertToBlob({ type: "image/png" }));
    return { data, width, height, tabId: tab.id, url: tab.url };
  },
};

// Local folders: off unless the user turns them on, and only the folders the user typed into Options.
commands.local_config = async () => {
  const { localEnabled = false, localFolders = [] } = await browser.storage.local.get(["localEnabled", "localFolders"]);
  return { enabled: !!localEnabled, folders: localEnabled ? localFolders : [] };
};

// Page-level commands handled by content.js
for (const c of ["read_page", "get_page_text", "find", "click", "type", "key", "scroll", "form_input"]) {
  commands[c] = async (args) => (await content(args.tabId, c, args)).result;
}

function summarize(cmd, args, result) {
  const a = { ...args };
  if (typeof a.text === "string") a.text = `(${a.text.length} characters)`; // never store what was typed
  let s = JSON.stringify(a);
  if (s === "{}") s = "";
  if (cmd === "screenshot" && result) s += ` → ${result.width}x${result.height}`;
  return s.slice(0, 200);
}

async function handleRequest(msg) {
  const { id, cmd, args = {} } = msg;
  const replyPort = port;
  const reply = (body) => { if (replyPort && port === replyPort) replyPort.postMessage({ id, ...body }); };
  if (!enabled) { reply({ ok: false, error: "Claude for Firefox is switched off in Firefox." }); return; }
  let url = "";
  try {
    const t = await resolveTab(args.tabId).catch(() => null);
    url = t ? t.url : "";
  } catch (e) { /* ignore */ }
  try {
    const fn = Object.hasOwn(commands, cmd) ? commands[cmd] : null;
    if (!fn) throw new Error(`Unknown command: ${cmd}`);
    const result = await fn(args);
    if (cmd !== "local_config") audit({ time: new Date().toISOString(), cmd, url, summary: summarize(cmd, args, result) });
    reply({ ok: true, result });
  } catch (e) {
    const error = (e && e.message) || String(e);
    audit({ time: new Date().toISOString(), cmd, url, summary: `ERROR: ${error}`.slice(0, 200) });
    reply({ ok: false, error });
  }
}

// ---------------- popup messaging ----------------
browser.runtime.onMessage.addListener((msg) => {
  if (!msg) return undefined;
  if (msg.type === "status") return Promise.resolve(status());
  if (msg.type === "retry") {
    if (enabled && !port) { backoff = 1000; connect(); }
    return Promise.resolve(status());
  }
  return undefined;
});

// ---------------- first install: open the setup page ----------------
browser.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install") browser.tabs.create({ url: browser.runtime.getURL("setup.html") });
});

// ---------------- start ----------------
(async () => {
  await loadSettings();
  setBadge();
  connect();
})();
