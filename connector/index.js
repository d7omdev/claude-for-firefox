#!/usr/bin/env node
"use strict";
// stdout carries only MCP messages; anything that would print there goes to stderr instead.
console.log = console.error;
console.info = console.error;

const { VERSION, codes, log } = require("./lib/config");
const { link } = require("./lib/link");
const { serveStdio } = require("./lib/mcp");

function shutdown() {
  try { if (link.server) link.server.close(); } catch {}
  process.exit(0);
}
process.stdin.on("end", shutdown);
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

if (!codes.token) log("No connection code yet; waiting for one from FF_BRIDGE_TOKEN or connect_firefox.");
serveStdio(link);
link.start();
log(`Claude for Firefox connector ${VERSION} ready on stdio.`);
