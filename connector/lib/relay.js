"use strict";
const crypto = require("node:crypto");
const { wsConnect } = require("./websocket");
const { PORT, codes } = require("./config");
const { hmac, safeEqual } = require("./util");

const LOGIN_TIMEOUT_MS = 5000;

function relayHello(code, nonce) {
  const cnonce = crypto.randomBytes(32).toString("hex");
  return {
    expectedServerProof: hmac(code, `server|${nonce}|${cnonce}`),
    hello: JSON.stringify({ type: "hello", v: 2, role: "relay", cnonce, proof: hmac(code, `client|${nonce}|${cnonce}`) }),
  };
}

function startRelay(link) {
  wsConnect(PORT, (err, conn) => {
    if (err) {
      link.scheduleRetry(3000);
      return;
    }
    let welcomed = false;
    let expectedServerProof = null;
    // Something that never completes the login (for example a program squatting on the port) is dropped and retried.
    const loginTimer = setTimeout(() => { if (!welcomed) conn.close(4001); }, LOGIN_TIMEOUT_MS);
    loginTimer.unref();

    conn.on("message", (data) => {
      let msg;
      try { msg = JSON.parse(data); } catch { return; }
      if (welcomed) {
        if (msg.id != null) link.settle(msg);
        return;
      }
      if (msg.type === "challenge" && msg.v === 2 && typeof msg.nonce === "string" && !expectedServerProof && codes.token) {
        const h = relayHello(codes.token, msg.nonce);
        expectedServerProof = h.expectedServerProof;
        conn.send(h.hello);
        return;
      }
      // Accept the primary only if it proves it knows the code; otherwise it may be a program squatting on the port.
      if (msg.type === "welcome" && expectedServerProof && typeof msg.proof === "string" && safeEqual(msg.proof, expectedServerProof)) {
        welcomed = true;
        link.upstream = conn;
        link.note("Relay: connected to the primary bridge.");
        return;
      }
      if (msg.type === "welcome") link.note(`Port ${PORT} is held by something that couldn't prove it knows the connection code. Retrying.`);
      conn.close(4003);
    });

    conn.on("close", (code) => {
      if (link.upstream === conn) {
        link.upstream = null;
        link.failPending(conn, "The primary bridge stopped before answering.");
        link.note("Relay: the primary bridge stopped; taking over the port.");
      } else if (code === 4003) {
        link.note(`Port ${PORT} is held by something that refused our connection code. Retrying.`);
      }
      link.scheduleRetry(welcomed ? 300 : 3000);
    });
  });
}

// Log in to the primary bridge with a candidate code, then disconnect. Resolves true if the primary accepts it.
function primaryAccepts(code) {
  return new Promise((resolve) => {
    wsConnect(PORT, (err, conn) => {
      if (err) return resolve(false);
      let expected = null;
      let finished = false;
      const done = (ok) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        try { conn.close(1000); } catch {}
        resolve(ok);
      };
      const timer = setTimeout(() => done(false), LOGIN_TIMEOUT_MS);
      conn.on("message", (data) => {
        let msg;
        try { msg = JSON.parse(data); } catch { return done(false); }
        if (msg.type === "challenge" && !expected && typeof msg.nonce === "string") {
          const h = relayHello(code, msg.nonce);
          expected = h.expectedServerProof;
          conn.send(h.hello);
          return;
        }
        done(!!(msg.type === "welcome" && expected && typeof msg.proof === "string" && safeEqual(msg.proof, expected)));
      });
      conn.on("close", () => done(false));
    });
  });
}

module.exports = { startRelay, primaryAccepts };
