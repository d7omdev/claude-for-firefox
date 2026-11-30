import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import net from "node:net";
import { spawnSync } from "node:child_process";
import { VERSION, HOST_NAME, EXTENSION_ID } from "./config";
import { appDir, manifestTargets, checkAppDir, tokenFile, readToken, endpoint } from "./paths";

const WIN = process.platform === "win32";
const REG_KEY = `HKCU\\Software\\Mozilla\\NativeMessagingHosts\\${HOST_NAME}`;
// dist/lib/install.js -> the package root, which holds dist/, package.json and LICENSE.
const PACKAGE_ROOT = path.join(__dirname, "..", "..");
const out = (text: string): void => void process.stdout.write(`${text}\n`);

function copyApp(dir: string): string {
  const dest = path.join(dir, "app");
  if (fs.existsSync(dest) && fs.realpathSync(dest) === fs.realpathSync(PACKAGE_ROOT)) return dest;
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  for (const name of ["dist", "package.json", "LICENSE"]) {
    if (fs.existsSync(path.join(PACKAGE_ROOT, name))) fs.cpSync(path.join(PACKAGE_ROOT, name), path.join(dest, name), { recursive: true });
  }
  return dest;
}

const shQuote = (s: string): string => `'${s.replace(/'/g, "'\\''")}'`;

const batEsc = (s: string): string => s.replace(/%/g, "%%");

function writeLauncher(dir: string, entry: string): string {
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

function ensurePipeName(dir: string): void {
  const file = path.join(dir, "pipe-name");
  if (!fs.existsSync(file)) fs.writeFileSync(file, `\\\\.\\pipe\\claude-for-firefox-${crypto.randomBytes(8).toString("hex")}\n`, { mode: 0o600 });
}

function writeToken(dir: string): void {
  const file = tokenFile(dir);
  fs.writeFileSync(file, `${crypto.randomBytes(32).toString("hex")}\n`, { mode: 0o600 });
  if (!WIN) fs.chmodSync(file, 0o600);
}

// A helper that is still running holds the old code and the old token. Ask it to exit; Firefox then starts the new
// one by itself. Resolves when the helper has gone, or after a second; nothing running is not an error.
function stopRunningHost(dir: string): Promise<void> {
  return new Promise((resolve) => {
    const token = readToken(dir);
    let target: string;
    try { target = endpoint(dir); } catch { return resolve(); }
    if (!token) return resolve();
    const s = net.connect(target);
    const done = () => { clearTimeout(timer); s.destroy(); resolve(); };
    const timer = setTimeout(done, 1000);
    s.once("connect", () => s.write(`${JSON.stringify({ type: "shutdown", token })}\n`));
    s.on("error", done);
    s.on("close", done);
    s.resume();
  });
}

const reg = (): string => path.join(process.env.SystemRoot || "C:\\Windows", "System32", "reg.exe");

function writeManifests(dir: string, launcher: string): { name: string; file: string }[] {
  const manifest = { name: HOST_NAME, description: "Claude for Firefox", path: launcher, type: "stdio", allowed_extensions: [EXTENSION_ID] };
  const written = manifestTargets({ appFolder: dir }).map(({ name, dir: target }) => {
    fs.mkdirSync(target, { recursive: true });
    const file = path.join(target, `${HOST_NAME}.json`);
    fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
    return { name, file };
  });
  if (WIN && !process.env.CLAUDE_FOR_FIREFOX_MOZ_DIR) {
    const r = spawnSync(reg(), ["add", REG_KEY, "/ve", "/t", "REG_SZ", "/d", written[0]!.file, "/f"], { stdio: "ignore", cwd: dir });
    if (r.status !== 0) throw new Error("Couldn't register the helper with Firefox in the Windows registry.");
  }
  return written;
}

// No shell on Windows (claude there is a .cmd file), so the command is printed for the user instead of run.
const claude = (args: string[], dir: string) => spawnSync("claude", args, { stdio: "ignore", cwd: fs.existsSync(dir) ? dir : os.tmpdir() });
const claudeAvailable = (dir: string): boolean => { const r = claude(["--version"], dir); return !r.error && r.status === 0; };
const addCommand = (entry: string): string => `claude mcp add firefox -s user -- "${process.execPath}" "${entry}"`;

function registerWithClaude(dir: string, entry: string): void {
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

export interface InstallOptions { claude?: boolean }

export async function install({ claude: withClaude = true }: InstallOptions = {}): Promise<void> {
  const dir = appDir();
  checkAppDir(dir);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!WIN) fs.chmodSync(dir, 0o700);
  const entry = path.join(copyApp(dir), "dist", "index.js");
  if (WIN) ensurePipeName(dir);
  writeToken(dir);
  const launcher = writeLauncher(dir, entry);
  const manifests = writeManifests(dir, launcher);
  await stopRunningHost(dir);
  out(`Claude for Firefox helper ${VERSION} installed.\n\n  Helper:  ${launcher}\n${manifests.map((m) => `  ${m.name}: ${m.file}`).join("\n")}\n\nSet up for: ${manifests.map((m) => m.name).join(", ")}\n`);
  if (withClaude) registerWithClaude(dir, entry);
  out(summary(entry, withClaude));
}

function summary(entry: string, withClaude: boolean): string {
  const json = JSON.stringify({ mcpServers: { firefox: { command: process.execPath, args: [entry] } } }, null, 2);
  return [
    "All done. What's left:",
    "  1. If Firefox is open, it reconnects by itself in a few seconds.",
    "  2. Restart Claude Code (or Claude Desktop) so it picks up the new tools.",
    withClaude && !WIN ? "" : `\nTo add it to Claude Code later:\n  ${addCommand(entry)}`,
    "\nFor Claude Desktop or any other MCP app, add this to its MCP settings:\n",
    json,
  ].filter((l) => l !== "").join("\n");
}

const OWN_ENTRIES = ["app", "bridge.sock", "bridge-token", "pipe-name", "host.sh", "host.bat"];

export function uninstall({ claude: withClaude = true }: InstallOptions = {}): void {
  const dir = appDir();
  checkAppDir(dir);
  if (WIN && !process.env.CLAUDE_FOR_FIREFOX_MOZ_DIR) spawnSync(reg(), ["delete", REG_KEY, "/f"], { stdio: "ignore", cwd: fs.existsSync(dir) ? dir : os.tmpdir() });
  for (const { dir: target } of manifestTargets({ all: true, appFolder: dir })) fs.rmSync(path.join(target, `${HOST_NAME}.json`), { force: true });
  if (withClaude) {
    if (WIN) out("To remove it from Claude Code, run:\n\n  claude mcp remove firefox -s user\n");
    else if (claudeAvailable(dir)) claude(["mcp", "remove", "firefox", "-s", "user"], dir);
  }
  for (const name of OWN_ENTRIES) {
    try { fs.rmSync(path.join(dir, name), { recursive: true, force: true }); } catch (e) { out(`Couldn't remove ${path.join(dir, name)}: ${(e as Error).message}`); }
  }
  try { fs.rmdirSync(dir); } catch { /* not empty or already gone: leave it */ }
  out("Claude for Firefox helper removed. You can also remove the add-on from Firefox.");
}
