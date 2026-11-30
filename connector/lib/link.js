"use strict";
const net = require("node:net");
const { endpoint, readToken } = require("./paths");
const { NOT_CONNECTED } = require("./messages");
const { MAX_LINE } = require("./config");

const CALL_TIMEOUT_MS = 40_000;

// Connection from this MCP server to the native host. Opened lazily on each call, so it also works when Firefox
// is started after Claude. The first line sent is the hello carrying the install-time token.
const link = {
  sock: null,
  connecting: null,
  pending: new Map(), // id -> { sock, resolve, reject, timer }
  nextId: 1,

  failPending(reason, sock) {
    for (const [id, p] of this.pending) {
      if (sock && p.sock !== sock) continue;
      clearTimeout(p.timer);
      this.pending.delete(id);
      p.reject(new Error(reason));
    }
  },

  onLine(line, sock) {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (!msg || typeof msg !== "object" || Array.isArray(msg)) return;
    if (msg.type === "error") { this.failPending(String(msg.error || NOT_CONNECTED), sock); return; }
    const p = this.pending.get(msg.id);
    if (!p || p.sock !== sock) return;
    this.pending.delete(msg.id);
    clearTimeout(p.timer);
    if (msg.ok) p.resolve(msg.result);
    else p.reject(new Error(msg.error || "Firefox reported an error without details."));
  },

  connect() {
    if (this.sock) return Promise.resolve(this.sock);
    if (!this.connecting) this.connecting = this.open().finally(() => { this.connecting = null; });
    return this.connecting;
  },

  open() {
    return new Promise((resolve, reject) => {
      let target;
      const token = readToken();
      try { target = endpoint(); } catch { return reject(new Error(NOT_CONNECTED)); }
      if (!token) return reject(new Error(NOT_CONNECTED));
      const s = net.connect(target);
      let buf = "";
      s.setEncoding("utf8");
      s.on("error", () => reject(new Error(NOT_CONNECTED)));
      s.once("connect", () => {
        this.sock = s;
        s.write(`${JSON.stringify({ type: "hello", token })}\n`);
        resolve(s);
      });
      s.on("data", (d) => {
        buf += d;
        if (buf.length > MAX_LINE) { s.destroy(); return; }
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          if (line) this.onLine(line, s);
        }
      });
      s.on("close", () => {
        if (this.sock === s) this.sock = null;
        this.failPending("Firefox disconnected before answering.", s);
      });
    });
  },

  async forward(cmd, args) {
    const s = await this.connect();
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Firefox didn't answer "${cmd}" within ${CALL_TIMEOUT_MS / 1000} seconds. The page may be busy or showing a pop-up window. Check the Firefox window, then try again.`));
      }, CALL_TIMEOUT_MS);
      this.pending.set(id, { sock: s, resolve, reject, timer });
      s.write(`${JSON.stringify({ id, cmd, args })}\n`);
    });
  },
};

module.exports = { link };
