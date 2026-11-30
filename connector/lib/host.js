"use strict";
const fs = require("node:fs");
const net = require("node:net");
const { VERSION, log } = require("./config");
const { appDir, endpoint, readToken } = require("./paths");
const { encode, createDecoder } = require("./frame");
const { createRouter } = require("./router");
const { createLocal } = require("./local");

function nothingListening(target) {
  return new Promise((resolve) => {
    const probe = net.connect(target);
    probe.once("connect", () => { probe.destroy(); resolve(false); });
    probe.once("error", () => resolve(true));
  });
}

async function listen(server, dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const target = endpoint(dir);
  const unixSocket = process.platform !== "win32";
  if (unixSocket) {
    fs.chmodSync(dir, 0o700);
    if (fs.existsSync(target)) {
      if (!(await nothingListening(target))) throw new Error("another Claude for Firefox helper is already running");
      fs.unlinkSync(target); // stale socket from a crashed helper
    }
  }
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(target, resolve); });
  if (unixSocket) fs.chmodSync(target, 0o600);
  return { target, ino: unixSocket ? fs.statSync(target).ino : null };
}

function runHost() {
  const token = readToken(appDir());
  if (!token) log("No bridge token found; refusing MCP connections until the install command is run again.");
  const router = createRouter((msg) => process.stdout.write(encode(msg)), token);
  const local = createLocal((cmd, args) => router.ask(cmd, args));
  router.local.handle = local.info;
  const server = net.createServer((socket) => router.attach(socket));
  let socketPath = null;
  let socketIno = null;

  function removeOwnSocket() {
    if (!socketPath || socketIno === null) return;
    try { if (fs.statSync(socketPath).ino === socketIno) fs.unlinkSync(socketPath); } catch {}
  }

  function shutdown() {
    router.closeAll();
    local.close();
    server.close();
    removeOwnSocket();
    process.exit(0);
  }

  process.stdin.on("data", createDecoder((m) => router.fromAddon(m), () => log("Ignored an unreadable message from Firefox."), (n) => { log(`Firefox announced a ${n}-byte message; stopping.`); shutdown(); }));
  process.stdin.on("end", shutdown);
  process.stdin.on("close", shutdown);
  process.stdout.on("error", shutdown);
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);

  listen(server, appDir()).then(
    ({ target, ino }) => { socketPath = target; socketIno = ino; process.stdout.write(encode({ type: "ready", version: VERSION })); log(`Helper ${VERSION} ready.`); },
    (e) => { log(`Couldn't start: ${e.message}`); process.exit(1); },
  );
}

module.exports = { runHost };
