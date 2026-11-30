"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { CODE_PATTERN } = require("./util");

const VERSION = require("../package.json").version;
const log = (...a) => process.stderr.write(`[claude-for-firefox] ${a.join(" ")}\n`);

const PORT = (() => {
  const p = parseInt(process.env.FF_BRIDGE_PORT || "8765", 10);
  return p >= 1 && p <= 65535 ? p : 8765;
})();

const CODE_FILE = (() => {
  const xdg = process.env.XDG_CONFIG_HOME;
  const base = xdg && path.isAbsolute(xdg) ? xdg : path.join(os.homedir(), ".config");
  return path.join(base, "claude-for-firefox", "connection-code");
})();

function saveCode(code) {
  try {
    fs.mkdirSync(path.dirname(CODE_FILE), { recursive: true });
    fs.writeFileSync(CODE_FILE, `${code}\n`, { mode: 0o600 });
    return true;
  } catch (e) {
    log(`Couldn't save the connection code: ${e.message}`);
    return false;
  }
}

function loadCode() {
  const fromEnv = (process.env.FF_BRIDGE_TOKEN || "").trim();
  if (fromEnv) return fromEnv;
  try {
    const saved = fs.readFileSync(CODE_FILE, "utf8").trim();
    return CODE_PATTERN.test(saved) ? saved : "";
  } catch {
    return "";
  }
}

// A code pasted into connect_firefox stays "pending" until the add-on actually logs in with it. Only then does it
// replace the working code and get saved, so a typo can never overwrite a code that works.
const codes = {
  token: loadCode(),
  pending: "",
  commitPending() {
    if (!this.pending) return;
    this.token = this.pending;
    this.pending = "";
    saveCode(this.token);
    log("The new connection code worked and is saved.");
  },
  adopt(code) {
    this.token = code;
    saveCode(code);
  },
};

module.exports = { VERSION, PORT, CODE_FILE, log, codes };
