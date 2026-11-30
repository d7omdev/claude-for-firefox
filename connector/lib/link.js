"use strict";
const { codes, log } = require("./config");
const { NOT_CONNECTED, NO_CODE } = require("./messages");
const { startPrimary } = require("./primary");
const { startRelay } = require("./relay");

const CALL_TIMEOUT_MS = 30_000;

// The first copy to bind the port is the primary and holds the add-on's connection. Later copies join it as
// relays and forward their calls; if the primary exits, a relay takes over the port.
const link = {
  server: null, // primary: listening HTTP server
  ext: null, // primary: the add-on's connection
  extInfo: null, // primary: { version } the add-on reported at login
  upstream: null, // relay: connection to the primary
  pending: new Map(), // id -> { resolve, reject, timer, via }
  nextId: 1,
  retryTimer: null,
  lastNote: "",

  note(msg) {
    if (msg === this.lastNote) return;
    this.lastNote = msg;
    log(msg);
  },

  failPending(via, reason) {
    for (const [id, p] of this.pending) {
      if (p.via !== via) continue;
      clearTimeout(p.timer);
      this.pending.delete(id);
      p.reject(new Error(reason));
    }
  },

  settle(msg) {
    const p = this.pending.get(msg.id);
    if (!p) return;
    this.pending.delete(msg.id);
    clearTimeout(p.timer);
    if (msg.ok) p.resolve(msg.result);
    else p.reject(new Error(msg.error || "Firefox reported an error without details."));
  },

  scheduleRetry(ms) {
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => this.start(), ms);
    this.retryTimer.unref();
  },

  start() {
    if (this.server || this.upstream) return;
    startPrimary(this);
  },

  startRelay() {
    startRelay(this);
  },

  forward(cmd, args) {
    return new Promise((resolve, reject) => {
      if (!codes.token) return reject(new Error(NO_CODE));
      const via = this.server ? this.ext : this.upstream;
      if (!via || via.readyState !== 1) return reject(new Error(NOT_CONNECTED));
      const id = this.nextId++;
      const ms = via === this.upstream ? CALL_TIMEOUT_MS + 5000 : CALL_TIMEOUT_MS;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Firefox didn't answer "${cmd}" within ${ms / 1000} seconds. The page may be busy or showing a pop-up window. Check the Firefox window, then try again.`));
      }, ms);
      this.pending.set(id, { resolve, reject, timer, via });
      via.send(JSON.stringify({ id, cmd, args }));
    });
  },
};

module.exports = { link };
