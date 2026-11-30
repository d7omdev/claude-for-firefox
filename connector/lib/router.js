"use strict";
const crypto = require("node:crypto");
const { log, MAX_LINE } = require("./config");
const { FORWARDED_CMDS } = require("./tools");
const { safeEqual } = require("./util");
const { REINSTALL } = require("./messages");

const ADDON_TIMEOUT_MS = 35_000;

// Sits in the native host: MCP servers (one per Claude session) talk to it over a local socket in
// newline-delimited JSON; their requests are renumbered, sent to the add-on, and answers routed back.
// Clients must open with {"type":"hello","token":...} matching `token`; with no token configured every client is refused.
function createRouter(sendToAddon, token = null) {
  const pending = new Map(); // hostId -> { client, clientId, resolve, timer }
  const clients = new Set();
  const local = { handle: null };
  let nextId = crypto.randomBytes(4).readUInt32LE(0);
  let addonVersion = null;

  function settle(hostId, body) {
    const p = pending.get(hostId);
    if (!p) return;
    pending.delete(hostId);
    clearTimeout(p.timer);
    if (p.resolve) p.resolve(body);
    else if (!p.client.destroyed) p.client.write(`${JSON.stringify({ id: p.clientId, ...body })}\n`);
  }

  function ask(cmd, args, client, clientId) {
    const id = nextId++;
    const entry = { client, clientId };
    const promise = client ? null : new Promise((resolve) => { entry.resolve = resolve; });
    entry.timer = setTimeout(() => settle(id, { ok: false, error: `Firefox didn't answer "${cmd}" in time.` }), ADDON_TIMEOUT_MS);
    pending.set(id, entry);
    try {
      sendToAddon({ id, cmd, args });
    } catch (e) {
      settle(id, { ok: false, error: e.message });
    }
    return promise && promise.then((r) => { if (!r.ok) throw new Error(r.error); return r.result; });
  }

  const OWN = { connection_status: async () => ({ connected: true, addon_version: addonVersion || "unknown" }), local_info: async () => local.handle() };

  async function onClientMessage(client, msg) {
    if (!msg || msg.id == null || typeof msg.cmd !== "string") return;
    const own = Object.hasOwn(OWN, msg.cmd) ? OWN[msg.cmd] : null;
    if (!own && !FORWARDED_CMDS.has(msg.cmd)) {
      if (!client.destroyed) client.write(`${JSON.stringify({ id: msg.id, ok: false, error: `Command not allowed: ${msg.cmd.slice(0, 50)}` })}\n`);
      return;
    }
    if (!own) return void ask(msg.cmd, msg.args || {}, client, msg.id);
    let body;
    try { body = { ok: true, result: await own() }; } catch (e) { body = { ok: false, error: e.message }; }
    if (!client.destroyed) client.write(`${JSON.stringify({ id: msg.id, ...body })}\n`);
  }

  function helloOk(line) {
    try {
      const m = JSON.parse(line);
      return !!token && m && m.type === "hello" && typeof m.token === "string" && safeEqual(m.token, token);
    } catch { return false; }
  }

  function refuse(socket) {
    log("Refused an MCP connection without a valid token.");
    socket.end(`${JSON.stringify({ type: "error", error: `Not authorised. ${REINSTALL}` })}\n`, () => socket.destroy());
  }

  function attach(socket) {
    clients.add(socket);
    let buf = "";
    let authed = false;
    let refused = false;
    socket.setEncoding("utf8");
    socket.on("data", (d) => {
      if (refused) return;
      buf += d;
      if (buf.length > MAX_LINE) { log("Dropped an MCP connection: message too large."); socket.destroy(); return; }
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (!authed) {
          if (!helloOk(line)) { refused = true; refuse(socket); return; }
          authed = true;
          continue;
        }
        try { onClientMessage(socket, JSON.parse(line)); } catch { log("Ignored an unreadable message from an MCP server."); }
      }
    });
    socket.on("error", () => {});
    socket.on("close", () => {
      clients.delete(socket);
      for (const [id, p] of pending) if (p.client === socket) { clearTimeout(p.timer); pending.delete(id); }
    });
  }

  function fromAddon(msg) {
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "hello") { addonVersion = String(msg.version || "unknown").slice(0, 32); return; }
    if (msg.id != null) settle(msg.id, msg.ok ? { ok: true, result: msg.result } : { ok: false, error: msg.error || "Firefox reported an error without details." });
  }

  function closeAll() {
    for (const id of [...pending.keys()]) settle(id, { ok: false, error: "Firefox disconnected before answering." });
    for (const c of clients) c.destroy();
  }

  return { attach, fromAddon, closeAll, ask: (cmd, args) => ask(cmd, args, null), local };
}

module.exports = { createRouter };
