"use strict";
const test = require("node:test");
const assert = require("node:assert");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const EXPECTED_TOOLS = [
  "connection_status", "connect_firefox", "tabs_list", "tab_open", "tab_select", "tab_close", "navigate", "screenshot",
  "read_page", "get_page_text", "find", "click", "type", "key", "scroll", "form_input", "open_local", "wait",
];

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

test("initialize and tools/list over stdio", async (t) => {
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(__dirname, "..", "index.js")], {
    env: {
      ...process.env,
      FF_BRIDGE_PORT: String(port),
      FF_BRIDGE_TOKEN: "test-code-0123456789abcdef",
      XDG_CONFIG_HOME: path.join(os.tmpdir(), "cff-test-config"),
    },
    stdio: ["pipe", "pipe", "ignore"],
  });
  t.after(() => child.kill());

  const replies = new Map();
  let buf = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (d) => {
    buf += d;
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const msg = JSON.parse(buf.slice(0, nl));
      buf = buf.slice(nl + 1);
      replies.get(msg.id)?.(msg);
    }
  });
  const rpc = (id, method, params = {}) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no reply to ${method}`)), 5000);
      replies.set(id, (m) => { clearTimeout(timer); resolve(m); });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });

  const init = await rpc(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } });
  assert.deepStrictEqual(init.result.serverInfo, { name: "firefox", title: "Claude for Firefox", version: "1.1.0" });

  const list = await rpc(2, "tools/list");
  assert.deepStrictEqual(list.result.tools.map((x) => x.name), EXPECTED_TOOLS);

  const status = await rpc(3, "tools/call", { name: "connection_status", arguments: {} });
  assert.match(status.result.content[0].text, /"connected": false/);

  const bad = await rpc(4, "tools/call", { name: "tab_open", arguments: { url: "file:///etc/passwd" } });
  assert.strictEqual(bad.result.isError, true);
});
