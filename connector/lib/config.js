"use strict";

const VERSION = require("../package.json").version;
const HOST_NAME = "claude_for_firefox";
const EXTENSION_ID = "claude-for-firefox@d7om.dev";
const log = (...a) => process.stderr.write(`[claude-for-firefox] ${a.join(" ")}\n`);

const MAX_LINE = 16 * 1024 * 1024;

module.exports = { VERSION, HOST_NAME, EXTENSION_ID, MAX_LINE, log };
