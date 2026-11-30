"use strict";
const http = require("node:http");
const crypto = require("node:crypto");
const { WsConn, WS_GUID, MAX_PAYLOAD } = require("./websocket");
const { PORT, VERSION, codes, log } = require("./config");
const { hmac, safeEqual, sameMajorMinor } = require("./util");
const { LOCAL_KEY, serveLocal } = require("./local");
const { localStatus } = require("./status");

const MAX_UNAUTHENTICATED = 16;
const LOGIN_TIMEOUT_MS = 5000;
let unauthenticated = 0;

// Login (protocol v2): mutual challenge-response, so the connection code never crosses the wire.
// server -> client: { type: "challenge", v: 2, nonce }
// client -> server: { type: "hello", v: 2, role?, cnonce, proof: HMAC(code, "client|" + nonce + "|" + cnonce) }
// server -> client: { type: "welcome", v: 2, proof: HMAC(code, "server|" + nonce + "|" + cnonce) }
// The client accepts commands only after checking the server's proof, so a program squatting on the port learns
// nothing it can replay. The "client|"/"server|" prefixes stop reflection.
function verifyHello(msg, nonce) {
  const valid = msg && msg.type === "hello" && msg.v === 2 &&
    typeof msg.cnonce === "string" && /^[0-9a-f]{32,128}$/.test(msg.cnonce) &&
    typeof msg.proof === "string" && /^[0-9a-f]{64}$/.test(msg.proof);
  if (!valid) return null;
  for (const code of [codes.token, codes.pending].filter(Boolean)) {
    if (safeEqual(msg.proof, hmac(code, `client|${nonce}|${msg.cnonce}`))) {
      return { usedPending: code !== codes.token, serverProof: hmac(code, `server|${nonce}|${msg.cnonce}`) };
    }
  }
  return null;
}

function startPrimary(link) {
  const srv = http.createServer((req, res) => {
    if (req.url && req.url.startsWith("/local/")) {
      serveLocal(link, req, res).catch(() => { try { res.writeHead(500).end(); } catch {} });
      return;
    }
    res.writeHead(426, { "Content-Type": "text/plain" });
    res.end("Claude for Firefox bridge: WebSocket connections only.\n");
  });
  srv.on("upgrade", (req, socket) => acceptUpgrade(link, req, socket));
  srv.on("listening", () => {
    link.server = srv;
    link.note(`Primary: listening on 127.0.0.1, port ${PORT}`);
  });
  srv.on("error", (e) => {
    if (link.server === srv) {
      log(`Server error: ${e.message}`);
      return;
    }
    try { srv.close(); } catch {}
    if (e.code === "EADDRINUSE") {
      link.note(`Port ${PORT} is in use; joining the running bridge as a relay.`);
      link.startRelay();
      return;
    }
    link.note(`Couldn't listen on port ${PORT} (${e.code || e.message}). Retrying in 10 seconds.`);
    link.scheduleRetry(10000);
  });
  srv.listen(PORT, "127.0.0.1");
}

function acceptUpgrade(link, req, socket) {
  const origin = req.headers.origin;
  const handshakeNonce = req.headers["sec-websocket-key"];
  if (origin && !/^moz-extension:\/\//i.test(origin)) {
    log(`Refused a connection from ${origin}: only the Firefox add-on may connect.`);
    socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    return;
  }
  if (!handshakeNonce || String(req.headers.upgrade || "").toLowerCase() !== "websocket") {
    socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
    return;
  }
  const accept = crypto.createHash("sha1").update(handshakeNonce + WS_GUID).digest("base64");
  socket.write(
    `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );
  socket.setNoDelay(true);
  onConnection(link, new WsConn(socket, false), origin);
}

function onConnection(link, conn, origin) {
  if (unauthenticated >= MAX_UNAUTHENTICATED) {
    conn.close(1013);
    return;
  }
  unauthenticated++;
  let role = null; // "extension" | "relay"
  let counted = true;
  const uncount = () => { if (counted) { counted = false; unauthenticated--; } };
  const nonce = crypto.randomBytes(32).toString("hex");
  const authTimer = setTimeout(() => { if (!role) conn.close(4001); }, LOGIN_TIMEOUT_MS);
  conn.send(JSON.stringify({ type: "challenge", v: 2, nonce }));

  conn.on("message", (data) => {
    let msg;
    try { msg = JSON.parse(data); } catch { conn.close(4002); return; }
    if (!role) {
      clearTimeout(authTimer);
      role = login(link, conn, origin, msg, nonce);
      if (role) { uncount(); conn.maxPayload = MAX_PAYLOAD; }
      return;
    }
    if (role === "relay") return handleRelayCommand(link, conn, msg);
    if (msg && msg.id != null) link.settle(msg);
  });

  conn.on("close", () => {
    clearTimeout(authTimer);
    uncount();
    if (link.ext !== conn) return;
    link.ext = null;
    link.failPending(conn, "Firefox disconnected before answering.");
    log("Firefox add-on disconnected.");
  });
}

// Returns the connection's role once it has logged in, or null after refusing it.
function login(link, conn, origin, msg, nonce) {
  const verified = verifyHello(msg, nonce);
  if (!verified) {
    log("Refused a connection: wrong or missing connection code.");
    conn.close(4003);
    return null;
  }
  if (verified.usedPending) codes.commitPending();
  const welcome = JSON.stringify({ type: "welcome", v: 2, proof: verified.serverProof });

  if (msg.role === "relay") {
    if (origin) { conn.close(4003); return null; } // relays are local processes, never browser pages
    conn.send(welcome);
    log("Another bridge copy joined as a relay.");
    return "relay";
  }
  if (!origin) {
    log("Refused an add-on connection without a moz-extension origin.");
    conn.close(4003);
    return null;
  }
  if (link.ext && link.ext !== conn) {
    log("A newer add-on connection replaces the old one.");
    try { link.ext.close(4000); } catch {}
    link.failPending(link.ext, "The Firefox connection was replaced by a newer one.");
  }
  link.ext = conn;
  const version = String(msg.version || "unknown").slice(0, 32);
  link.extInfo = { version };
  conn.send(welcome);
  log(`Firefox add-on connected (add-on ${version}).`);
  if (!sameMajorMinor(version, VERSION)) {
    log(`The add-on is version ${version} but this connector is ${VERSION}. Update whichever is older.`);
  }
  return "extension";
}

function handleRelayCommand(link, conn, msg) {
  if (!msg || msg.id == null || !msg.cmd) return;
  const answer = (body) => conn.send(JSON.stringify({ id: msg.id, ...body }));
  if (msg.cmd === "local_key") return answer({ ok: true, result: { key: LOCAL_KEY } });
  if (msg.cmd === "connection_status") return answer({ ok: true, result: localStatus(link) });
  link.forward(msg.cmd, msg.args || {}).then(
    (result) => answer({ ok: true, result }),
    (e) => answer({ ok: false, error: e.message }),
  );
}

module.exports = { startPrimary, verifyHello };
