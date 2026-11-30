"use strict";
const fs = require("node:fs");
const { resolveFolders, localUrl } = require("./local-paths");

const isDirectory = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

async function openLocal(link, args) {
  const info = await link.forward("local_info", {});
  if (!info.enabled) {
    throw new Error("Local folders are switched off. In Firefox, click the Claude for Firefox icon and tick 'Local folders'. Then open the add-on's Options page and list the folders Claude may use.");
  }
  const folders = resolveFolders(info.folders);
  if (!folders.some(Boolean)) throw new Error("No folders are approved yet. In Firefox, open the Claude for Firefox add-on's Options page and list the folders Claude may use under Local folders.");
  if (isDirectory(String(args.path))) throw new Error("path must be a file (for example a .html page), not a folder.");
  let url = localUrl(args.path, folders, info);
  const params = args.params && typeof args.params === "object" ? args.params : {};
  const q = [];
  for (const [name, value] of Object.entries(params)) {
    if (!/^[A-Za-z0-9_.-]{1,40}$/.test(name)) throw new Error(`Bad parameter name: ${name}`);
    const v = String(value);
    // Values that are paths become addresses (they must be approved too); anything else is passed as text.
    const isPath = /^[a-zA-Z]:[\\/]/.test(v) || v.startsWith("/") || v.startsWith("\\\\");
    const out = isPath ? new URL(localUrl(v, folders, info)).pathname : v;
    q.push(`${encodeURIComponent(name)}=${encodeURIComponent(out)}`);
  }
  if (q.length) url += `?${q.join("&")}`;
  const tab = await link.forward("tab_open", { url });
  return { ...tab, opened: args.path };
}

module.exports = { openLocal };
