"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { PORT } = require("./config");
const { safeEqual } = require("./util");

// Read-only file serving for open_local, on the primary bridge's port. The add-on's Options page decides which
// folders are approved; Firefox add-ons can't open file:// addresses themselves.
const LOCAL_KEY = crypto.randomBytes(16).toString("hex"); // changes every time the primary starts
const LOCAL_TYPES = {
  ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".json": "application/json", ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml",
  ".wav": "audio/wav", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".opus": "audio/ogg", ".flac": "audio/flac",
  ".mp4": "video/mp4", ".webm": "video/webm", ".glb": "model/gltf-binary", ".gltf": "model/gltf+json", ".pdf": "application/pdf",
};
let localCache = { at: 0, cfg: null };

// Read fresh (at most 3 s old) so turning local folders off in the add-on takes effect at once.
async function localConfig(link) {
  if (Date.now() - localCache.at < 3000 && localCache.cfg) return localCache.cfg;
  const cfg = await link.forward("local_config", {});
  const folders = [];
  for (const f of Array.isArray(cfg.folders) ? cfg.folders : []) {
    try { folders.push(fs.realpathSync(path.resolve(String(f)))); } catch { folders.push(null); } // keep positions stable
  }
  localCache = { at: Date.now(), cfg: { enabled: !!cfg.enabled, folders } };
  return localCache.cfg;
}

function inside(folder, p) {
  const norm = (x) => (process.platform === "win32" ? x.toLowerCase() : x);
  const f = norm(folder.endsWith(path.sep) ? folder : folder + path.sep);
  return norm(p + path.sep).startsWith(f);
}

function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || ""));
  if (!m || !(m[1] || m[2])) return null;
  const start = Math.max(0, m[1] ? parseInt(m[1], 10) : size - parseInt(m[2], 10));
  const end = Math.min(size - 1, m[1] && m[2] ? parseInt(m[2], 10) : size - 1);
  return { start, end };
}

function resolveRequestedFile(cfg, parts) {
  const folder = cfg.folders[parseInt(parts[3], 10)];
  if (!folder || !/^\d+$/.test(parts[3])) return { code: 404, text: "Not found." };
  let rel;
  try { rel = parts.slice(4).map((x) => decodeURIComponent(x)); } catch { return { code: 400, text: "Bad address." }; }
  if (rel.some((x) => x === ".." || x.includes("\\") || x.includes("/") || x.includes("\0"))) return { code: 400, text: "Bad address." };
  let file;
  try { file = fs.realpathSync(path.join(folder, ...rel)); } catch { return { code: 404, text: "Not found." }; }
  if (!inside(folder, file)) return { code: 403, text: "Outside the approved folder." };
  return { file };
}

async function serveLocal(link, req, res) {
  const deny = (code, text) => { res.writeHead(code, { "Content-Type": "text/plain", "Cache-Control": "no-store" }); res.end(`${text}\n`); };
  const host = String(req.headers.host || "").toLowerCase();
  if (host !== `127.0.0.1:${PORT}` && host !== `localhost:${PORT}`) return deny(403, "Forbidden."); // blocks DNS rebinding
  if (req.method !== "GET" && req.method !== "HEAD") return deny(405, "Read-only.");
  const parts = req.url.split("?")[0].split("/"); // ["", "local", key, n, ...rel]
  if (parts.length < 5 || !safeEqual(parts[2] || "", LOCAL_KEY)) return deny(404, "Not found.");
  let cfg;
  try { cfg = await localConfig(link); } catch { return deny(503, "Firefox isn't connected."); }
  if (!cfg.enabled) return deny(403, "Local folders are turned off in the Claude for Firefox add-on.");
  const found = resolveRequestedFile(cfg, parts);
  if (!found.file) return deny(found.code, found.text);
  let st;
  try { st = fs.statSync(found.file); } catch { return deny(404, "Not found."); }
  if (!st.isFile()) return deny(404, "Not found."); // no folder listings
  const headers = {
    "Content-Type": LOCAL_TYPES[path.extname(found.file).toLowerCase()] || "application/octet-stream",
    "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Accept-Ranges": "bytes",
  };
  const range = parseRange(req.headers.range, st.size);
  if (!range) {
    res.writeHead(200, { ...headers, "Content-Length": st.size });
    if (req.method === "HEAD") return res.end();
    return fs.createReadStream(found.file).pipe(res);
  }
  const { start, end } = range;
  if (start > end) { res.writeHead(416, { "Content-Range": `bytes */${st.size}` }); return res.end(); }
  res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${st.size}`, "Content-Length": end - start + 1 });
  if (req.method === "HEAD") return res.end();
  fs.createReadStream(found.file, { start, end }).pipe(res);
}

// Folders end in "/" so pages can load files relative to them.
function localUrl(p, cfg, key) {
  let real;
  try { real = fs.realpathSync(path.resolve(String(p))); } catch { throw new Error(`Couldn't find ${p} on this computer.`); }
  const i = cfg.folders.findIndex((f) => f && inside(f, real));
  if (i < 0) throw new Error(`${p} isn't inside a folder you approved. In Firefox, open the Claude for Firefox add-on's Options page and add its folder under Local folders.`);
  const rel = path.relative(cfg.folders[i], real).split(path.sep).filter(Boolean).map(encodeURIComponent).join("/");
  const dir = fs.statSync(real).isDirectory();
  return `http://127.0.0.1:${PORT}/local/${key}/${i}/${rel}${dir && rel ? "/" : ""}`;
}

async function openLocal(link, args) {
  const cfg = await localConfig(link);
  if (!cfg.enabled) {
    throw new Error("Local folders are switched off. In Firefox, click the Claude for Firefox icon and tick 'Local folders'. Then open the add-on's Options page and list the folders Claude may use.");
  }
  if (!cfg.folders.some(Boolean)) throw new Error("No folders are approved yet. In Firefox, open the Claude for Firefox add-on's Options page and list the folders Claude may use under Local folders.");
  let key = LOCAL_KEY;
  if (!link.server) {
    try { key = (await link.forward("local_key", {})).key; } catch { throw new Error("The other running copy of the connector is out of date and can't serve local files. Close the other Claude window that is using Firefox, or restart Claude, then try again."); }
  }
  if (fs.existsSync(String(args.path)) && fs.statSync(String(args.path)).isDirectory()) throw new Error("path must be a file (for example a .html page), not a folder.");
  let url = localUrl(args.path, cfg, key);
  const params = args.params && typeof args.params === "object" ? args.params : {};
  const q = [];
  for (const [name, value] of Object.entries(params)) {
    if (!/^[A-Za-z0-9_.-]{1,40}$/.test(name)) throw new Error(`Bad parameter name: ${name}`);
    const v = String(value);
    // Values that are paths become addresses (they must be approved too); anything else is passed as text.
    const isPath = /^[a-zA-Z]:[\\/]/.test(v) || v.startsWith("/") || v.startsWith("\\\\");
    const out = isPath ? new URL(localUrl(v, cfg, key)).pathname : v;
    q.push(`${encodeURIComponent(name)}=${encodeURIComponent(out)}`);
  }
  if (q.length) url += `?${q.join("&")}`;
  const tab = await link.forward("tab_open", { url });
  return { ...tab, opened: args.path };
}

module.exports = { LOCAL_KEY, serveLocal, openLocal };
