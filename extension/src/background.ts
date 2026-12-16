/* Claude for Firefox: background page. Talks to the local helper through native messaging and runs its commands. */
import type { AuditEntry, BridgeStatus, HostProblem } from "./setup";
import { createNetworkLog, statusProblem, type NetEvent, type NetworkQuery } from "./lib/network";
import { loadUploads } from "./lib/upload";
import { originOf } from "./lib/origin";
import { createApprovals } from "./lib/approval";
import { ACTING_ON_TAB, createPrompter, refusalFor } from "./lib/ask";
import { STOPPED_MESSAGE, applyStopAction, isStopAction, stopRefusal } from "./lib/stop";
import { containerName, pickContainer, type ContainerInfo } from "./lib/containers";
import { ACTIVE_WINDOW_MS, QUEUE_MAX, MESSAGE_MAX, TOAST_GAP_MS, DEFAULT_DIALOG_MODE, createReportLimiter, dialogLine, isDialogMode, type DialogKind, type DialogMode, type DialogReport } from "./lib/dialog";

const HOST_NAME = "claude_for_firefox";
const AUDIT_MAX = 300;
const BACKOFF_MAX = 30000;
const STABLE_MS = 2000;

let enabled = true;
let port: browser.runtime.Port | null = null;
let connected = false;
let backoff = 1000;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let problem: HostProblem = "";
let lastError = "";
let dialogMode: DialogMode = DEFAULT_DIALOG_MODE;
let stopped = false;
let askBeforeActing = true;
let askAttention = false;

const approvals = createApprovals();
const FOLLOW_MAX_MS = 20000;
const followTimers = new Map<number, ReturnType<typeof setTimeout>>();
let askShown = new Set<number>();

// ---------------- badge / status ----------------
function setBadge(): void {
  let text: string, color: string;
  if (!enabled) { text = "OFF"; color = "#808080"; }
  else if (stopped) { text = "STOP"; color = "#c0392b"; }
  else if (askAttention) { text = "ASK"; color = "#d97757"; }
  else if (connected) { text = "ON"; color = "#1a9c3a"; }
  else { text = "…"; color = "#c98a00"; }
  browser.browserAction.setBadgeText({ text });
  browser.browserAction.setBadgeBackgroundColor({ color });
}

function currentStatus(): BridgeStatus {
  return { enabled, connected, problem, lastError, stopped };
}

// ---------------- connection ----------------
function disconnect(): void {
  clearTimeout(reconnectTimer ?? undefined);
  reconnectTimer = null;
  if (port) {
    const p = port;
    port = null;
    p.onMessage.removeListener(onHostMessage);
    p.onDisconnect.removeListener(onHostGone);
    try { p.disconnect(); } catch { /* ignore */ }
  }
  connected = false;
  setBadge();
}

function scheduleReconnect(): void {
  clearTimeout(reconnectTimer ?? undefined);
  if (!enabled) return;
  reconnectTimer = setTimeout(connect, backoff);
  backoff = Math.min(backoff * 2, BACKOFF_MAX);
}

// Only plain web addresses may be opened (the bridge checks this too). Other schemes such as calculator:,
// ms-settings:, search-ms:, vscode:, file:, view-source:, moz-extension:, data: or javascript: could hand off to
// other programs or privileged pages, and Firefox would ask the user to allow it.
function webUrlOrThrow(input: unknown): string {
  const s = String(input || "").trim();
  const refuse = (): never => { throw new Error("Only http(s) URLs are allowed. Other kinds of links (apps, files, browser pages) can't be opened."); };
  if (!s || s.includes("\\") || s.startsWith("//") || /[\u0000- \u007f]/.test(s)) refuse();
  let candidate = s;
  if (!/^https?:\/\//i.test(s)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[a-z0-9.-]+:\d+(\/|$)/i.test(s)) refuse();
    candidate = `https://${s}`;
  }
  let u: URL | undefined;
  try { u = new URL(candidate); } catch { refuse(); }
  if (!u || (u.protocol !== "http:" && u.protocol !== "https:") || u.username || u.password) return refuse();
  return u.href;
}

let connectedAt = 0;

function connect(): void {
  clearTimeout(reconnectTimer ?? undefined);
  reconnectTimer = null;
  if (!enabled) { setBadge(); return; }
  if (port) return;
  let p: browser.runtime.Port;
  try {
    p = browser.runtime.connectNative(HOST_NAME);
  } catch (e) {
    problem = "failed";
    lastError = String((e as Error).message || e);
    setBadge();
    scheduleReconnect();
    return;
  }
  port = p;
  p.onMessage.addListener(onHostMessage);
  p.onDisconnect.addListener(onHostGone);
  p.postMessage({ type: "hello", version: browser.runtime.getManifest().version, stopped, ask: askBeforeActing });
}

function onHostMessage(msg: { type?: string; id?: number | null; cmd?: unknown; args?: CmdArgs } | null): void {
  if (msg && msg.type === "ready") {
    connected = true;
    connectedAt = Date.now();
    backoff = 1000;
    problem = "";
    lastError = "";
    setBadge();
    return;
  }
  if (msg && msg.id != null && typeof msg.cmd === "string") handleRequest({ id: msg.id, cmd: msg.cmd, args: msg.args });
}

function onHostGone(p: browser.runtime.Port): void {
  if (port !== p) return;
  const detail = (p.error && p.error.message) || (browser.runtime.lastError && browser.runtime.lastError.message) || "";
  const wasStable = connected && Date.now() - connectedAt >= STABLE_MS;
  if (wasStable) backoff = 1000; // a helper that ran fine and exited (for example after an update) is restarted within a second
  port = null;
  connected = false;
  if (/no such native application|not found|not allowed|doesn't exist|does not exist/i.test(detail)) problem = "missing";
  else if (wasStable) problem = "lost";
  else problem = "failed";
  lastError = detail;
  setBadge();
  scheduleReconnect();
}

async function loadSettings(): Promise<void> {
  const st = await browser.storage.local.get("enabled");
  enabled = st.enabled !== undefined ? !!st.enabled : true;
  const { dialogMode: mode } = await browser.storage.local.get("dialogMode");
  dialogMode = isDialogMode(mode) ? mode : DEFAULT_DIALOG_MODE;
  const { askBeforeActing: ask } = await browser.storage.local.get("askBeforeActing");
  askBeforeActing = ask !== false;
  browser.storage.local.remove(["token", "port"]).catch(() => {});
}

browser.storage.onChanged.addListener(async (changes, area) => {
  if (area !== "local" || !("enabled" in changes || "dialogMode" in changes || "askBeforeActing" in changes)) return;
  await loadSettings();
  if ("askBeforeActing" in changes) {
    try { port?.postMessage({ type: "ask_mode", ask: askBeforeActing }); } catch { /* the helper learns it from the next hello */ }
    if (!askBeforeActing) prompter.settleAll("allow");
  }
  if (!("enabled" in changes)) return;
  if (!enabled) { await stopDialogs(); setStopped(false); prompter.settleAll("cancel"); approvals.clear(); }
  await syncHooks();
  syncNetwork();
  disconnect();
  backoff = 1000;
  if (enabled) connect();
});

// ---------------- page hooks (console and dialogs) ----------------
// Registered only while the add-on is on, so a switched-off add-on leaves every new page's console untouched.
let hooksRegistration: browser.contentScripts.RegisteredContentScript | null = null;

// Calls run one after another, so quick on/off toggles can't register the script twice or lose a registration.
let hooksChain: Promise<void> = Promise.resolve();

function syncHooks(): Promise<void> {
  hooksChain = hooksChain.then(async () => {
    if (enabled && !hooksRegistration) {
      hooksRegistration = await browser.contentScripts.register({
        matches: ["<all_urls>"], js: [{ file: "hooks.js" }], runAt: "document_start", allFrames: true, matchAboutBlank: true,
      });
    } else if (!enabled && hooksRegistration) {
      const r = hooksRegistration;
      hooksRegistration = null;
      await r.unregister();
    }
  }).catch(() => {});
  return hooksChain;
}

// ---------------- network log ----------------
// Non-blocking listeners that ask for no headers, so cookies and Authorization values are never seen.
const netLog = createNetworkLog();
const netFilter = { urls: ["<all_urls>"] };
interface NetEventApi { hasListener(h: unknown): boolean; addListener(h: unknown, filter: typeof netFilter): void; removeListener(h: unknown): void }
const netListeners = [
  [browser.webRequest.onBeforeRequest, netLog.before],
  [browser.webRequest.onBeforeRedirect, netLog.redirect],
  [browser.webRequest.onCompleted, netLog.complete],
  [browser.webRequest.onErrorOccurred, netLog.error],
] as unknown as [NetEventApi, (d: NetEvent) => void][];

function syncNetwork(): void {
  for (const [event, handler] of netListeners) {
    if (enabled && !event.hasListener(handler)) event.addListener(handler, netFilter);
    else if (!enabled && event.hasListener(handler)) event.removeListener(handler);
  }
  if (!enabled) netLog.clear();
}

const agentActive = new Map<number, number>();
const dialogQueue = new Map<number, string[]>();

function dialogState(tabId: number): { until: number; mode: DialogMode } {
  return { until: agentActive.get(tabId) ?? 0, mode: dialogMode };
}

const reports = createReportLimiter();
const toastPending = new Map<number, { n: number }>();

// Switched off: pages must stop answering dialogs at once, not when the window runs out.
async function stopDialogs(): Promise<void> {
  agentActive.clear();
  dialogQueue.clear();
  reports.clear();
  const tabs = await browser.tabs.query({}).catch(() => []);
  for (const t of tabs) {
    if (t.id !== undefined) browser.tabs.sendMessage(t.id, { __claudeHooks: true, cmd: "dialogs_until", args: { until: 0, mode: dialogMode } }).catch(() => {});
  }
}

const tellBar = (tabId: number): void => {
  browser.tabs.sendMessage(tabId, { __claudeBar: true, until: agentActive.get(tabId) ?? 0, stopped, ask: prompter.has(tabId) }, { frameId: 0 }).catch(() => {});
};

// ---------------- per-tab permission ----------------
// Claude may read any tab. Acting needs the user's OK unless Claude opened the tab (or it was opened from one).
let shownPending = new Set<number>();

async function refreshAsk(): Promise<void> {
  const now = new Set(prompter.pending());
  for (const id of new Set([...shownPending, ...now])) tellBar(id);
  shownPending = now;
  askShown = new Set([...askShown].filter((id) => now.has(id)));
  let attention = false;
  for (const id of now) {
    const t = await browser.tabs.get(id).catch(() => null);
    if (!t?.active || !askShown.has(id)) attention = true;
  }
  askAttention = attention;
  setBadge();
}

const prompter = createPrompter({
  now: Date.now,
  schedule: (fn, ms) => { const h = setTimeout(fn, ms); return () => clearTimeout(h); },
  onChange: () => { void refreshAsk(); },
});

function endFollow(tabId: number, url: string | undefined): void {
  clearTimeout(followTimers.get(tabId));
  followTimers.delete(tabId);
  approvals.settle(tabId, url);
}

function armFollow(tabId: number): void {
  clearTimeout(followTimers.get(tabId));
  followTimers.set(tabId, setTimeout(async () => {
    const t = await browser.tabs.get(tabId).catch(() => null);
    endFollow(tabId, t?.url);
  }, FOLLOW_MAX_MS));
}

browser.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.url !== undefined) approvals.onUrl(tabId, info.url);
  if (info.status === "complete" && approvals.following(tabId) && originOf(tab.url)) endFollow(tabId, tab.url);
});

browser.tabs.onActivated.addListener(() => { if (prompter.pending().length) void refreshAsk(); });

browser.tabs.onCreated.addListener(async (tab) => {
  if (tab.id === undefined || tab.openerTabId === undefined) return;
  const opener = await browser.tabs.get(tab.openerTabId).catch(() => null);
  if (!opener || opener.id === undefined || !approvals.check(opener.id, opener.url)) return;
  approvals.grant(tab.id, tab.url, true);
  armFollow(tab.id);
});

async function ensureApproved(cmd: string, args: CmdArgs): Promise<void> {
  if (!askBeforeActing || !ACTING_ON_TAB.has(cmd)) return;
  const tab = await resolveTab(args.tabId).catch(() => null);
  if (!tab || tab.id === undefined || approvals.check(tab.id, tab.url)) return;
  const id = tab.id;
  const answer = prompter.request(id);
  if (!isPrivileged(tab.url)) {
    try { await ensureContent(tab); askShown.add(id); void refreshAsk(); } catch { /* the toolbar badge and popup still show the question */ }
  }
  const result = await answer;
  if (result === "cancel") throw new Error(STOPPED_MESSAGE);
  if (result !== "allow") throw new Error(refusalFor(result, tab.title));
  const fresh = await browser.tabs.get(id).catch(() => tab);
  approvals.grant(id, fresh.url);
}

// Stop is global and lives only in memory, so a browser restart clears it. In-flight commands are failed by the
// helper at once; the page scripts check the flag again right before they dispatch events.
function setStopped(next: boolean): void {
  if (next === stopped) return;
  stopped = next;
  setBadge();
  try { port?.postMessage({ type: "stopped", stopped }); } catch { /* the helper learns it from the next hello */ }
  if (stopped) { void stopDialogs(); prompter.settleAll("cancel"); }
  browser.tabs.query({}).then((tabs) => { for (const t of tabs) if (t.id !== undefined) tellBar(t.id); }, () => {});
}

// Tells every frame of the tab that Claude is driving it, so their dialogs can be answered.
function markActive(tabId: number): void {
  if ((agentActive.get(tabId) ?? 0) < Date.now()) reports.newWindow(tabId);
  agentActive.set(tabId, Date.now() + ACTIVE_WINDOW_MS);
  tellBar(tabId);
  browser.tabs.sendMessage(tabId, { __claudeHooks: true, cmd: "dialogs_until", args: dialogState(tabId) }).catch(() => {});
}

const sendToast = (tabId: number, text: string): void => {
  browser.tabs.sendMessage(tabId, { __claude: true, cmd: "toast", args: { text } }, { frameId: 0 }).catch(() => {});
};

// At most one toast per TOAST_GAP_MS; the ones in between are folded into a single follow-up.
function toast(tabId: number, r: DialogReport): void {
  if (reports.toastNow(tabId, Date.now())) { sendToast(tabId, `Claude answered: ${r.kind} → ${r.label}`); return; }
  const waiting = toastPending.get(tabId);
  if (waiting) { waiting.n++; return; }
  const entry = { n: 1 };
  toastPending.set(tabId, entry);
  setTimeout(() => {
    toastPending.delete(tabId);
    reports.toastNow(tabId, Date.now());
    sendToast(tabId, `Claude answered ${entry.n} more dialog${entry.n > 1 ? "s" : ""}`);
  }, TOAST_GAP_MS);
}

// Past the cap the page's dialogs are still answered, just not reported.
function queueDialog(tabId: number, r: DialogReport): void {
  if (!reports.admit(tabId)) return;
  const list = [...(dialogQueue.get(tabId) ?? []), dialogLine(r)].slice(-QUEUE_MAX);
  dialogQueue.set(tabId, list);
  toast(tabId, r);
}

function withDialogs(tabId: number | undefined, result: unknown): unknown {
  const lines = tabId === undefined ? undefined : dialogQueue.get(tabId);
  if (tabId === undefined || !lines?.length) return result;
  dialogQueue.delete(tabId);
  if (typeof result === "string") return `${result}\n${lines.join("\n")}`;
  if (result && typeof result === "object" && !Array.isArray(result)) return { ...result, dialogs: lines };
  return result;
}

browser.tabs.onRemoved.addListener((id) => { approvals.revoke(id); prompter.forget(id); clearTimeout(followTimers.get(id)); followTimers.delete(id); agentActive.delete(id); dialogQueue.delete(id); reports.forget(id); netLog.remove(id); });

// ---------------- audit log ----------------
let auditChain: Promise<void> = Promise.resolve();
function audit(entry: AuditEntry): void {
  auditChain = auditChain.then(async () => {
    const { audit: list = [] } = (await browser.storage.local.get("audit")) as { audit?: AuditEntry[] };
    list.push(entry);
    if (list.length > AUDIT_MAX) list.splice(0, list.length - AUDIT_MAX);
    await browser.storage.local.set({ audit: list });
  }).catch(() => {});
}

// ---------------- helpers ----------------
interface CmdArgs { tabId?: number; url?: string; [key: string]: unknown }
type PageReply = { ok: true; result: unknown } | { ok: false; error: string };

function idOf(tab: browser.tabs.Tab): number {
  if (tab.id === undefined) throw new Error("The tab has no id.");
  return tab.id;
}

function isPrivileged(url: string | undefined): boolean {
  if (!url) return true;
  if (/^(about|moz-extension|view-source|chrome|resource|jar|data):/i.test(url)) return true;
  try {
    const h = new URL(url).hostname;
    if (h === "addons.mozilla.org" || h === "accounts-static.cdn.mozilla.net" || h === "support.mozilla.org") return true;
  } catch { return true; }
  return false;
}

async function resolveTab(tabId?: number): Promise<browser.tabs.Tab> {
  if (tabId != null) return browser.tabs.get(tabId);
  let [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab) [tab] = await browser.tabs.query({ active: true });
  if (!tab) throw new Error("No active tab found.");
  return tab;
}

function waitForComplete(tabId: number, timeoutMs = 15000, sawLoadingInitially = false): Promise<boolean> {
  return new Promise((resolve) => {
    let sawLoading = sawLoadingInitially;
    const done = (timedOut: boolean): void => {
      clearTimeout(timer);
      clearInterval(poll);
      browser.tabs.onUpdated.removeListener(onUpd);
      resolve(timedOut);
    };
    const onUpd = (id: number, info: { status?: string }): void => {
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
      } catch { done(false); }
    }, 250);
    const timer = setTimeout(() => done(true), timeoutMs);
  });
}

async function pageTab(tabId?: number): Promise<browser.tabs.Tab> {
  const tab = await resolveTab(tabId);
  if (isPrivileged(tab.url)) throw new Error(`Refusing to act on privileged page: ${tab.url}`);
  return tab;
}

async function ensureHooks(tab: browser.tabs.Tab): Promise<void> {
  const id = idOf(tab);
  const [loaded] = await browser.tabs.executeScript(id, { code: "!!window.__claudeHooksLoaded", runAt: "document_start" }).catch(() => [true]);
  if (!loaded) await browser.tabs.executeScript(id, { file: "hooks.js", runAt: "document_start" }).catch(() => {});
}

async function ensureContent(tab: browser.tabs.Tab): Promise<void> {
  const id = idOf(tab);
  const [loaded] = await browser.tabs.executeScript(id, { code: "!!window.__claudeBridgeLoaded", runAt: "document_start" })
    .catch((e: Error) => { throw new Error(`Cannot access this page (${tab.url}): ${e.message}`); });
  if (loaded) return;
  await browser.tabs.executeScript(id, { file: "overlay.js", runAt: "document_idle" });
  await browser.tabs.executeScript(id, { file: "content.js", runAt: "document_idle" });
}

// Commands that deliver input to the page. The page re-checks the host right before acting.
const INPUT_CMDS: ReadonlySet<string> = new Set(["click", "type", "key", "form_input", "scroll", "hover", "drag", "file_upload"]);

async function content(tabId: number | undefined, cmd: string, args: CmdArgs): Promise<{ tab: browser.tabs.Tab; result: unknown }> {
  const tab = await pageTab(tabId);
  await ensureContent(tab);
  let expectHost: string | undefined;
  if (INPUT_CMDS.has(cmd)) {
    // "" is a real value (it matches no page). Only an absent pin is re-read, right before acting.
    expectHost = typeof args._expectHost === "string" ? args._expectHost : undefined;
    if (expectHost === undefined) {
      const fresh = await browser.tabs.get(idOf(tab));
      expectHost = isPrivileged(fresh.url) ? undefined : originOf(fresh.url);
      if (expectHost === undefined) throw new Error(`Nothing was done: this tab is blank or not an ordinary web page (${fresh.url || "unknown"}). Open a page first.`);
    }
  }
  const sent = expectHost !== undefined ? { ...args, _expectHost: expectHost } : args;
  const res = (await browser.tabs.sendMessage(idOf(tab), { __claude: true, cmd, args: sent }, { frameId: 0 })) as PageReply | undefined;
  if (!res) throw new Error("No response from page.");
  if (!res.ok) throw new Error(res.error);
  return { tab, result: res.result };
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const ZOOM_MAX_SIDE = 1568;
const ZOOM_TARGET_SIDE = 1000;

interface Viewport { width: number; height: number; dpr: number; scrollX: number; scrollY: number }

// Brings the tab to the front, makes sure the page script is loaded and hides its overlay for the capture.
async function readyForCapture(tabId: number | undefined): Promise<Viewport & { tab: browser.tabs.Tab }> {
  let tab = await pageTab(tabId);
  if (!tab.active) {
    tab = (await browser.tabs.update(idOf(tab), { active: true }))!;
    await sleep(350);
  }
  await ensureContent(tab);
  const vp = (await browser.tabs.sendMessage(idOf(tab), { __claude: true, cmd: "viewport", args: {} }, { frameId: 0 })) as PageReply | undefined;
  if (!vp || !vp.ok) throw new Error((vp && !vp.ok && vp.error) || "Could not read viewport size.");
  return { tab, ...(vp.result as Viewport) };
}

// captureVisibleTab takes whatever tab is showing, so a switch or navigation mid-capture would leak another page.
async function assertUnchanged(before: browser.tabs.Tab): Promise<void> {
  const now = await browser.tabs.get(idOf(before)).catch(() => null);
  if (!now || !now.active || now.url !== before.url) throw new Error("The tab changed during the screenshot. Try again.");
}

function sendToPage(tab: browser.tabs.Tab, cmd: string, args: unknown): void {
  browser.tabs.sendMessage(idOf(tab), { __claude: true, cmd, args }, { frameId: 0 }).catch(() => {});
}

// The user's containers; empty when containers are switched off (query throws, or returns false on old Firefox).
async function containers(): Promise<ContainerInfo[]> {
  try {
    const list = (await browser.contextualIdentities.query({})) as browser.contextualIdentities.ContextualIdentity[] | false;
    return list ? list.map((c) => ({ cookieStoreId: c.cookieStoreId, name: c.name, color: c.color, icon: c.icon })) : [];
  } catch {
    return [];
  }
}

// ---------------- commands ----------------
type Command = (args: CmdArgs) => Promise<unknown>;

const commands: Record<string, Command> = {
  async tabs_list() {
    const [tabs, boxes] = await Promise.all([browser.tabs.query({}), containers()]);
    return tabs.map((t) => {
      const container = containerName(boxes, t.cookieStoreId);
      return { tabId: t.id, title: t.title, url: t.url, active: t.active, windowId: t.windowId, ...(container ? { container } : {}), ...(askBeforeActing ? { claudeMayAct: t.id !== undefined && approvals.check(t.id, t.url) } : {}) };
    });
  },

  async containers_list() {
    return (await containers()).map(({ name, color, icon, cookieStoreId }) => ({ name, color, icon, cookieStoreId }));
  },

  async tab_host({ tabId }) {
    const tab = await resolveTab(tabId);
    return { tabId: idOf(tab), origin: originOf(tab.url) ?? null };
  },

  async tab_open({ url, container, new_window, window_title }) {
    const safe = webUrlOrThrow(url);
    const preface = typeof window_title === "string" ? window_title.replace(/[\r\n]+/g, " ").slice(0, 60) : "";
    if (preface && new_window !== true) throw new Error("window_title only works together with new_window: true.");
    const box = typeof container === "string" && container.trim() ? pickContainer(await containers(), container) : undefined;
    const store = box ? { cookieStoreId: box.cookieStoreId } : {};
    let t: browser.tabs.Tab;
    if (new_window === true) {
      // titlePreface goes before the page title, so window managers can match the window (e.g. a Hyprland windowrule on title).
      const win = await browser.windows.create({ url: safe, focused: true, ...store, ...(preface ? { titlePreface: preface } : {}) });
      // The new tab is the window's active one. Not tabs[0]: browsers that sync tabs across windows (Zen) put the user's
      // own tabs first, and granting those would let Claude act in a tab the user opened.
      const [active] = await browser.tabs.query({ windowId: win.id, active: true });
      const only = win.tabs?.length === 1 ? win.tabs[0] : undefined;
      const opened = active ?? only;
      if (!opened) throw new Error("Firefox opened the window but didn't say which tab is new. Use tabs_list to find it.");
      t = opened;
    } else {
      t = await browser.tabs.create({ url: safe, active: true, ...store });
    }
    const id = idOf(t);
    approvals.grant(id, t.url, true);
    armFollow(id);
    markActive(id);
    await browser.windows.update(t.windowId!, { focused: true }).catch(() => {});
    const timedOut = await waitForComplete(id);
    const now = await browser.tabs.get(id);
    endFollow(id, now.url);
    const boxName = box ? containerName(await containers(), now.cookieStoreId) : undefined;
    return {
      tabId: id, url: now.url, title: now.title, windowId: now.windowId,
      ...(boxName ? { container: boxName } : {}), ...(new_window === true ? { newWindow: true } : {}),
      ...(timedOut ? { note: "load not complete after 15 s" } : {}),
    };
  },

  async tab_select({ tabId }) {
    const t = await browser.tabs.update(tabId as number, { active: true });
    await browser.windows.update(t!.windowId!, { focused: true }).catch(() => {});
    return { tabId: t!.id, title: t!.title, url: t!.url };
  },

  async tab_close({ tabId }) {
    await browser.tabs.remove(tabId as number);
    return { closed: tabId };
  },

  async navigate({ url, tabId }) {
    const tab = await resolveTab(tabId);
    const id = idOf(tab);
    const target = String(url).trim();
    const next = target === "back" || target === "forward" ? target : webUrlOrThrow(target);
    const wait = waitForComplete(id);
    approvals.follow(id);
    armFollow(id);
    let timedOut: boolean;
    let now: browser.tabs.Tab;
    try {
      if (next === "back") await browser.tabs.goBack(id);
      else if (next === "forward") await browser.tabs.goForward(id);
      else await browser.tabs.update(id, { url: next });
      timedOut = await wait;
      now = await browser.tabs.get(id);
    } finally {
      const after = await browser.tabs.get(id).catch(() => null);
      endFollow(id, after?.url);
    }
    return { tabId: now.id, url: now.url, title: now.title, ...(timedOut ? { note: "load not complete after 15 s. If Firefox is asking 'Leave page?', the user has unsaved changes there; ask them." } : {}) };
  },

  async screenshot({ tabId }) {
    const { tab, width, height } = await readyForCapture(tabId);
    await sleep(60);
    const dataUrl = await browser.tabs.captureVisibleTab(tab.windowId!, { format: "png" });
    await assertUnchanged(tab);
    const bmp = await createImageBitmap(await (await fetch(dataUrl)).blob());
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bmp, 0, 0, width, height);
    const data = await blobToBase64(await canvas.convertToBlob({ type: "image/png" }));
    return { data, width, height, tabId: tab.id, url: tab.url };
  },

  async zoom({ tabId, x, y, width, height, scale }) {
    const { tab, width: vw, height: vh, dpr, scrollX, scrollY } = await readyForCapture(tabId);
    const left = Math.min(Math.max(Math.round(x as number), 0), vw);
    const top = Math.min(Math.max(Math.round(y as number), 0), vh);
    const w = Math.min(Math.round(width as number), vw - left);
    const h = Math.min(Math.round(height as number), vh - top);
    if (w < 1 || h < 1) throw new Error(`The region is outside the ${vw}x${vh} viewport.`);
    const fit = Math.min(Math.max(ZOOM_TARGET_SIDE / Math.max(w, h), dpr), 4);
    const px = Math.min((scale as number | undefined) ?? fit, ZOOM_MAX_SIDE / Math.max(w, h));
    await sleep(60);
    // rect is relative to the document, not the viewport
    const dataUrl = await browser.tabs.captureVisibleTab(tab.windowId!, {
      format: "png", rect: { x: left + scrollX, y: top + scrollY, width: w, height: h }, scale: px,
    });
    await assertUnchanged(tab);
    const bmp = await createImageBitmap(await (await fetch(dataUrl)).blob());
    const region = { x: left, y: top, width: w, height: h };
    sendToPage(tab, "flash_region", region);
    return { data: dataUrl.split(",")[1] ?? "", region, outWidth: bmp.width, outHeight: bmp.height, tabId: tab.id, url: tab.url };
  },

  async resize_window({ tabId, width, height }) {
    const tab = await resolveTab(tabId);
    const winId = tab.windowId!;
    const before = await browser.windows.get(winId);
    await browser.windows.update(winId, { state: "normal", width: width as number, height: height as number });
    await sleep(300);
    const after = await browser.windows.get(winId);
    const size = (w: browser.windows.Window): string => `${w.width}x${w.height}`;
    const [viewport] = await browser.tabs.executeScript(idOf(tab), { code: "innerWidth + 'x' + innerHeight" }).catch(() => [undefined]);
    return {
      windowId: winId, requested: `${width}x${height}`, window: size(after), viewport: viewport ?? "unknown",
      previous: size(before), ...(before.state !== "normal" ? { previousState: before.state } : {}),
      ...(size(after) !== `${width}x${height}` ? { note: "the window manager ignored the size" } : {}),
    };
  },

  async read_console_messages({ tabId, ...query }) {
    const tab = await pageTab(tabId);
    if (tab.incognito) throw new Error("Console capture is off in private windows.");
    await ensureHooks(tab);
    const text = await browser.tabs.sendMessage(idOf(tab), { __claudeHooks: true, cmd: "console_read", args: query }, { frameId: 0 }) as string | undefined;
    if (typeof text !== "string") throw new Error("Console capture is not running on this page. Reload the tab and try again.");
    return text;
  },

  async read_network_requests({ tabId, clear, ...query }) {
    const tab = await pageTab(tabId);
    const q = query as NetworkQuery;
    const problem = q.status ? statusProblem(q.status) : "";
    if (problem) throw new Error(problem);
    const text = netLog.read(idOf(tab), tab.url ?? "", q);
    if (clear) netLog.clear(idOf(tab));
    return text;
  },

  async file_upload(args) {
    const { localEnabled = false, uploadsEnabled = false } = (await browser.storage.local.get(["localEnabled", "uploadsEnabled"])) as { localEnabled?: boolean; uploadsEnabled?: boolean };
    if (!localEnabled || !uploadsEnabled) throw new Error("File uploads are off. The user can allow them in the Claude for Firefox add-on's Options page, under Local folders.");
    const files = await loadUploads(args.files);
    return (await content(args.tabId, "file_upload", { ...args, files })).result;
  },

  // Local folders: off unless the user turns them on, and only the folders the user typed into Options.
  async local_config() {
    const { localEnabled = false, localFolders = [], uploadsEnabled = false } = (await browser.storage.local.get(["localEnabled", "localFolders", "uploadsEnabled"])) as { localEnabled?: boolean; localFolders?: string[]; uploadsEnabled?: boolean };
    return { enabled: !!localEnabled, folders: localEnabled ? localFolders : [], uploads: !!localEnabled && !!uploadsEnabled };
  },
};

// Page-level commands handled by content.ts
for (const c of ["read_page", "get_page_text", "find", "click", "type", "key", "scroll", "form_input", "hover", "drag"]) {
  commands[c] = async (args) => (await content(args.tabId, c, args)).result;
}

function summarize(cmd: string, args: CmdArgs, result: unknown): string {
  const a = { ...args };
  if (typeof a.text === "string") a.text = `(${a.text.length} characters)`; // never store what was typed
  delete a._expectHost;
  if (Array.isArray(a.files)) a.files = a.files.map((f: { name?: string; size?: number }) => `${f.name} (${f.size} bytes)`); // names and sizes only, never addresses or contents
  let s = JSON.stringify(a);
  if (s === "{}") s = "";
  if (cmd === "zoom" && result) s += ` → ${(result as { outWidth: number }).outWidth}x${(result as { outHeight: number }).outHeight}`;
  if (cmd === "screenshot" && result) s += ` → ${(result as { width: number }).width}x${(result as { height: number }).height}`;
  return s.slice(0, 200);
}

// Only commands that act on the page keep the dialog-answering window open; reads don't.
const ACTING_CMDS: ReadonlySet<string> = new Set([...INPUT_CMDS, "navigate", "tab_open"]);

const NO_TAB_CMDS: ReadonlySet<string> = new Set(["tabs_list", "containers_list", "tab_host", "local_config", "tab_open", "tab_close"]);

async function handleRequest(msg: { id: number; cmd: string; args?: CmdArgs }): Promise<void> {
  const { id, cmd, args = {} } = msg;
  const replyPort = port;
  const reply = (body: { ok: true; result: unknown } | { ok: false; error: string }): void => { if (replyPort && port === replyPort) replyPort.postMessage({ id, ...body }); };
  if (!enabled) { reply({ ok: false, error: "Claude for Firefox is switched off in Firefox." }); return; }
  const refused = stopRefusal(stopped, cmd);
  if (refused) { reply({ ok: false, error: refused }); return; }
  let url = "";
  let t: browser.tabs.Tab | null = null;
  try {
    t = await resolveTab(args.tabId).catch(() => null);
    url = (t && t.url) || "";
  } catch { /* ignore */ }
  const priv = !!t?.incognito;
  if (priv) url = "private window";
  try {
    const fn = Object.hasOwn(commands, cmd) ? commands[cmd] : null;
    if (!fn) throw new Error(`Unknown command: ${cmd}`);
    await ensureApproved(cmd, args);
    if (t?.id !== undefined && ACTING_CMDS.has(cmd) && !NO_TAB_CMDS.has(cmd)) markActive(t.id);
    const result = withDialogs(t?.id ?? (args.tabId as number | undefined), await fn(args));
    if (stopRefusal(stopped, cmd)) throw new Error(STOPPED_MESSAGE);
    if (cmd !== "local_config" && cmd !== "tab_host") audit({ time: new Date().toISOString(), cmd, url, summary: priv ? "private window" : summarize(cmd, args, result) });
    reply({ ok: true, result });
  } catch (e) {
    const error = stopRefusal(stopped, cmd) ?? ((e as Error)?.message || String(e));
    audit({ time: new Date().toISOString(), cmd, url, summary: priv ? "private window" : `ERROR: ${error}`.slice(0, 200) });
    reply({ ok: false, error });
  }
}

// ---------------- popup messaging ----------------
interface HookMessage { type?: string; allow?: unknown; tabId?: unknown; action?: unknown; kind?: unknown; message?: unknown; label?: unknown }
interface TabLine { tabId: number; title: string; host: string }

async function tabLines(ids: number[]): Promise<TabLine[]> {
  const out: TabLine[] = [];
  for (const id of ids) {
    const t = await browser.tabs.get(id).catch(() => null);
    if (!t) continue;
    const origin = originOf(t.url);
    out.push({ tabId: id, title: t.incognito ? "Private window" : (t.title || "").slice(0, 80), host: t.incognito ? "" : origin ? origin.replace(/^https?:\/\//, "") : "" });
  }
  return out;
}

async function permissions(): Promise<{ ask: boolean; allowed: TabLine[]; pending: TabLine[] }> {
  const live: number[] = [];
  for (const id of approvals.ids()) {
    const t = await browser.tabs.get(id).catch(() => null);
    if (t && approvals.check(id, t.url)) live.push(id);
  }
  return { ask: askBeforeActing, allowed: await tabLines(live), pending: await tabLines(prompter.pending()) };
}

const isKind = (v: unknown): v is DialogKind => v === "alert" || v === "confirm" || v === "prompt";

browser.runtime.onMessage.addListener((msg: HookMessage | undefined, sender: browser.runtime.MessageSender) => {
  if (!msg) return undefined;
  const tabId = sender.tab?.id;
  if (msg.type === "dialogs_query") return Promise.resolve(tabId === undefined || !enabled ? { until: 0, mode: dialogMode } : { ...dialogState(tabId), private: !!sender.tab?.incognito });
  if (msg.type === "dialog") {
    if (tabId !== undefined && isKind(msg.kind) && typeof msg.message === "string" && typeof msg.label === "string") {
      queueDialog(tabId, { kind: msg.kind, message: msg.message.slice(0, MESSAGE_MAX), label: msg.label.slice(0, 120) });
    }
    return undefined;
  }
  if (msg.type === "bar_query") return Promise.resolve({ until: tabId === undefined ? 0 : agentActive.get(tabId) ?? 0, stopped, ask: tabId !== undefined && prompter.has(tabId) });
  if (msg.type === "ask_answer") {
    const id = tabId ?? (typeof msg.tabId === "number" ? msg.tabId : undefined);
    if (enabled && id !== undefined && typeof msg.allow === "boolean") prompter.answer(id, msg.allow);
    return Promise.resolve(true);
  }
  if (msg.type === "revoke") {
    if (tabId === undefined && typeof msg.tabId === "number") approvals.revoke(msg.tabId);
    return Promise.resolve(true);
  }
  if (msg.type === "permissions") return tabId === undefined ? permissions() : undefined;
  if (msg.type === "control") {
    if (enabled && isStopAction(msg.action)) setStopped(applyStopAction(stopped, msg.action));
    return Promise.resolve(currentStatus());
  }
  if (msg.type === "status") return Promise.resolve(currentStatus());
  if (msg.type === "retry") {
    if (enabled && !port) { backoff = 1000; connect(); }
    return Promise.resolve(currentStatus());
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
  await syncHooks().catch(() => {});
  syncNetwork();
  setBadge();
  connect();
})();
