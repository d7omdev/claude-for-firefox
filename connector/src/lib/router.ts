import crypto from "node:crypto";
import type net from "node:net";
import { log, MAX_LINE } from "./config";
import { FORWARDED_CMDS, askWaitMs } from "./tools";
import { safeEqual } from "./util";
import { REINSTALL, STOPPED, ALLOWED_WHILE_STOPPED } from "./messages";

const ADDON_TIMEOUT_MS = 35_000;

type Body = { ok: true; result: unknown } | { ok: false; error: string };

interface PendingEntry {
  cmd: string;
  client: net.Socket | null | undefined;
  clientId: unknown;
  resolve?: (body: Body) => void;
  timer?: NodeJS.Timeout;
}

interface ClientMessage { id?: unknown; cmd?: unknown; args?: Record<string, unknown> }

// Sits in the native host: MCP servers (one per Claude session) talk to it over a local socket in
// newline-delimited JSON; their requests are renumbered, sent to the add-on, and answers routed back.
// Clients must open with {"type":"hello","token":...} matching `token`; with no token configured every client is refused.
export interface RouterOptions {
  // Token currently on disk; the installer writes a new one before asking the old host to stop.
  currentToken?: () => string | null;
  onShutdown?: () => void;
}

export function createRouter(sendToAddon: (msg: unknown) => void, token: string | null = null, { currentToken = () => null, onShutdown = () => {} }: RouterOptions = {}) {
  const pending = new Map<number, PendingEntry>(); // hostId -> entry
  const clients = new Set<net.Socket>();
  const local: { handle: (() => Promise<unknown>) | null } = { handle: null };
  let nextId = crypto.randomBytes(4).readUInt32LE(0);
  let addonVersion: string | null = null;
  let stopped = false;
  let askBeforeActing = false;

  function settle(hostId: number, body: Body): void {
    const p = pending.get(hostId);
    if (!p) return;
    pending.delete(hostId);
    clearTimeout(p.timer);
    if (p.resolve) p.resolve(body);
    else if (p.client && !p.client.destroyed) p.client.write(`${JSON.stringify({ id: p.clientId, ...body })}\n`);
  }

  function ask(cmd: string, args: Record<string, unknown>, client?: net.Socket | null, clientId?: unknown): Promise<unknown> | null {
    const id = nextId++;
    const entry: PendingEntry = { cmd, client, clientId };
    const promise = client ? null : new Promise<Body>((resolve) => { entry.resolve = resolve; });
    entry.timer = setTimeout(() => settle(id, { ok: false, error: `Firefox didn't answer "${cmd}" in time.` }), ADDON_TIMEOUT_MS + askWaitMs(cmd));
    pending.set(id, entry);
    try {
      sendToAddon({ id, cmd, args });
    } catch (e) {
      settle(id, { ok: false, error: (e as Error).message });
    }
    return promise && promise.then((r) => { if (!r.ok) throw new Error(r.error); return r.result; });
  }

  const OWN: Record<string, () => Promise<unknown>> = {
    connection_status: async () => ({ connected: true, addon_version: addonVersion || "unknown", stopped, ask_before_acting: askBeforeActing }),
    local_info: async () => local.handle!(),
  };

  async function onClientMessage(client: net.Socket, msg: ClientMessage): Promise<void> {
    if (!msg || msg.id == null || typeof msg.cmd !== "string") return;
    const cmd = msg.cmd;
    const own = Object.hasOwn(OWN, cmd) ? OWN[cmd]! : null;
    if (!own && !FORWARDED_CMDS.has(cmd)) {
      if (!client.destroyed) client.write(`${JSON.stringify({ id: msg.id, ok: false, error: `Command not allowed: ${cmd.slice(0, 50)}` })}\n`);
      return;
    }
    if (!own && stopped && !ALLOWED_WHILE_STOPPED.has(cmd)) {
      if (!client.destroyed) client.write(`${JSON.stringify({ id: msg.id, ok: false, error: STOPPED })}\n`);
      return;
    }
    if (!own) return void ask(cmd, msg.args || {}, client, msg.id);
    let body: Body;
    try { body = { ok: true, result: await own() }; } catch (e) { body = { ok: false, error: (e as Error).message }; }
    if (!client.destroyed) client.write(`${JSON.stringify({ id: msg.id, ...body })}\n`);
  }

  function helloOk(line: string): boolean {
    try {
      const m = JSON.parse(line);
      return !!token && m && m.type === "hello" && typeof m.token === "string" && safeEqual(m.token, token);
    } catch { return false; }
  }

  function shutdownOk(line: string): boolean {
    try {
      const m = JSON.parse(line);
      if (!m || m.type !== "shutdown" || typeof m.token !== "string") return false;
      return [token, currentToken()].some((t) => !!t && safeEqual(m.token, t));
    } catch { return false; }
  }

  function refuse(socket: net.Socket): void {
    log("Refused an MCP connection without a valid token.");
    socket.end(`${JSON.stringify({ type: "error", error: `Not authorised. ${REINSTALL}` })}\n`, () => socket.destroy());
  }

  function attach(socket: net.Socket): void {
    clients.add(socket);
    let buf = "";
    let authed = false;
    let refused = false;
    socket.setEncoding("utf8");
    socket.on("data", (d: string) => {
      if (refused) return;
      buf += d;
      if (buf.length > MAX_LINE) { log("Dropped an MCP connection: message too large."); socket.destroy(); return; }
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (!authed) {
          if (shutdownOk(line)) { refused = true; log("Stopping: asked to by the installer."); socket.end(onShutdown); return; }
          if (!helloOk(line)) { refused = true; refuse(socket); return; }
          authed = true;
          continue;
        }
        try { void onClientMessage(socket, JSON.parse(line)); } catch { log("Ignored an unreadable message from an MCP server."); }
      }
    });
    socket.on("error", () => {});
    socket.on("close", () => {
      clients.delete(socket);
      for (const [id, p] of pending) if (p.client === socket) { clearTimeout(p.timer); pending.delete(id); }
    });
  }

  function fromAddon(msg: { type?: string; version?: unknown; stopped?: unknown; ask?: unknown; id?: number | null; ok?: boolean; result?: unknown; error?: string } | null): void {
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "hello") { addonVersion = String(msg.version || "unknown").slice(0, 32); setStopped(msg.stopped === true); askBeforeActing = msg.ask === true; return; }
    if (msg.type === "ask_mode") { askBeforeActing = msg.ask === true; return; }
    if (msg.type === "stopped") { setStopped(msg.stopped === true); return; }
    if (msg.id != null) settle(msg.id, msg.ok ? { ok: true, result: msg.result } : { ok: false, error: msg.error || "Firefox reported an error without details." });
  }

  // In-flight commands fail at once instead of finishing what the user just stopped.
  function setStopped(on: boolean): void {
    stopped = on;
    if (!on) return;
    for (const [id, p] of [...pending]) if (!ALLOWED_WHILE_STOPPED.has(p.cmd)) settle(id, { ok: false, error: STOPPED });
  }

  function closeAll(): void {
    stopped = false;
    askBeforeActing = false;
    for (const id of [...pending.keys()]) settle(id, { ok: false, error: "Firefox disconnected before answering." });
    for (const c of clients) c.destroy();
  }

  return { attach, fromAddon, closeAll, ask: (cmd: string, args: Record<string, unknown>) => ask(cmd, args, null), local };
}
