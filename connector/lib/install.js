"use strict";
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { VERSION, HOST_NAME, EXTENSION_ID } = require("./config");
const { appDir, manifestTargets, checkAppDir, tokenFile } = require("./paths");

const WIN = process.platform === "win32";
const REG_KEY = `HKCU\\Software\\Mozilla\\NativeMessagingHosts\\${HOST_NAME}`;
const PACKAGE_ROOT = path.join(__dirname, "..");
const out = (text) => process.stdout.write(`${text}\n`);

function copyApp(dir) {
  const dest = path.join(dir, "app");
  if (fs.existsSync(dest) && fs.realpathSync(dest) === fs.realpathSync(PACKAGE_ROOT)) return dest;
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  for (const name of ["index.js", "lib", "package.json", "LICENSE"]) {
    if (fs.existsSync(path.join(PACKAGE_ROOT, name))) fs.cpSync(path.join(PACKAGE_ROOT, name), path.join(dest, name), { recursive: true });
  }
  return dest;
}

const shQuote = (s) => `'${s.replace(/'/g, "'\\''")}'`;

const batEsc = (s) => s.replace(/%/g, "%%");

function writeLauncher(dir, entry) {
  if (WIN) {
    const file = path.join(dir, "host.bat");
    fs.writeFileSync(file, `@echo off\r\n"${batEsc(process.execPath)}" "${batEsc(entry)}" host %*\r\n`);
    return file;
  }
  const file = path.join(dir, "host.sh");
  fs.writeFileSync(file, `#!/bin/sh\nexec ${shQuote(process.execPath)} ${shQuote(entry)} host "$@"\n`, { mode: 0o755 });
  fs.chmodSync(file, 0o755);
  return file;
}

function ensurePipeName(dir) {
  const file = path.join(dir, "pipe-name");
  if (!fs.existsSync(file)) fs.writeFileSync(file, `\\\\.\\pipe\\claude-for-firefox-${crypto.randomBytes(8).toString("hex")}\n`, { mode: 0o600 });
}

function writeToken(dir) {
  const file = tokenFile(dir);
  fs.writeFileSync(file, `${crypto.randomBytes(32).toString("hex")}\n`, { mode: 0o600 });
  if (!WIN) fs.chmodSync(file, 0o600);
}

const reg = () => path.join(process.env.SystemRoot || "C:\\Windows", "System32", "reg.exe");

function writeManifests(dir, launcher) {
  const manifest = { name: HOST_NAME, description: "Claude for Firefox", path: launcher, type: "stdio", allowed_extensions: [EXTENSION_ID] };
  const written = manifestTargets({ appFolder: dir }).map(({ name, dir: target }) => {
    fs.mkdirSync(target, { recursive: true });
    const file = path.join(target, `${HOST_NAME}.json`);
    fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
    return { name, file };
  });
  if (WIN && !process.env.CLAUDE_FOR_FIREFOX_MOZ_DIR) {
    const r = spawnSync(reg(), ["add", REG_KEY, "/ve", "/t", "REG_SZ", "/d", written[0].file, "/f"], { stdio: "ignore", cwd: dir });
    if (r.status !== 0) throw new Error("Couldn't register the helper with Firefox in the Windows registry.");
  }
  return written;
}

// No shell on Windows (claude there is a .cmd file), so the command is printed for the user instead of run.
const claude = (args, dir) => spawnSync("claude", args, { stdio: "ignore", cwd: fs.existsSync(dir) ? dir : os.tmpdir() });
const claudeAvailable = (dir) => { const r = claude(["--version"], dir); return !r.error && r.status === 0; };
const addCommand = (entry) => `claude mcp add firefox -s user -- "${process.execPath}" "${entry}"`;

function registerWithClaude(dir, entry) {
  if (WIN) return out("Add it to Claude Code by running this in a terminal:\n\n  " + addCommand(entry) + "\n");
  if (!claudeAvailable(dir)) {
    out("Claude Code wasn't found on this computer. When you have it, run:\n\n  " + addCommand(entry) + "\n");
    return;
  }
  claude(["mcp", "remove", "firefox", "-s", "user"], dir);
  const r = claude(["mcp", "add", "firefox", "-s", "user", "--", process.execPath, entry], dir);
  if (r.status === 0) out("Added Claude for Firefox to Claude Code.");
  else out("Couldn't add it to Claude Code automatically. Run this yourself:\n\n  " + addCommand(entry) + "\n");
}

function install({ claude: withClaude = true } = {}) {
  const dir = appDir();
  checkAppDir(dir);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!WIN) fs.chmodSync(dir, 0o700);
  const entry = path.join(copyApp(dir), "index.js");
  if (WIN) ensurePipeName(dir);
  writeToken(dir);
  const launcher = writeLauncher(dir, entry);
  const manifests = writeManifests(dir, launcher);
  out(`Claude for Firefox helper ${VERSION} installed.\n\n  Helper:  ${launcher}\n${manifests.map((m) => `  ${m.name}: ${m.file}`).join("\n")}\n\nSet up for: ${manifests.map((m) => m.name).join(", ")}\n`);
  if (withClaude) registerWithClaude(dir, entry);
  out(summary(entry, withClaude));
}

function summary(entry, withClaude) {
  const json = JSON.stringify({ mcpServers: { firefox: { command: process.execPath, args: [entry] } } }, null, 2);
  return [
    "All done. What's left:",
    "  1. If the Claude for Firefox add-on is open, reload it (Firefox restart isn't needed).",
    "  2. Restart Claude Code (or Claude Desktop) so it picks up the new tools.",
    withClaude && !WIN ? "" : `\nTo add it to Claude Code later:\n  ${addCommand(entry)}`,
    "\nFor Claude Desktop or any other MCP app, add this to its MCP settings:\n",
    json,
  ].filter((l) => l !== "").join("\n");
}

const OWN_ENTRIES = ["app", "bridge.sock", "bridge-token", "pipe-name", "host.sh", "host.bat"];

function uninstall({ claude: withClaude = true } = {}) {
  const dir = appDir();
  checkAppDir(dir);
  if (WIN && !process.env.CLAUDE_FOR_FIREFOX_MOZ_DIR) spawnSync(reg(), ["delete", REG_KEY, "/f"], { stdio: "ignore", cwd: fs.existsSync(dir) ? dir : os.tmpdir() });
  for (const { dir: target } of manifestTargets({ all: true, appFolder: dir })) fs.rmSync(path.join(target, `${HOST_NAME}.json`), { force: true });
  if (withClaude) {
    if (WIN) out("To remove it from Claude Code, run:\n\n  claude mcp remove firefox -s user\n");
    else if (claudeAvailable(dir)) claude(["mcp", "remove", "firefox", "-s", "user"], dir);
  }
  for (const name of OWN_ENTRIES) {
    try { fs.rmSync(path.join(dir, name), { recursive: true, force: true }); } catch (e) { out(`Couldn't remove ${path.join(dir, name)}: ${e.message}`); }
  }
  try { fs.rmdirSync(dir); } catch { /* not empty or already gone: leave it */ }
  out("Claude for Firefox helper removed. You can also remove the add-on from Firefox.");
}

module.exports = { install, uninstall };
