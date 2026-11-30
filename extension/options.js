"use strict";
const $ = (id) => document.getElementById(id);
const flash = (id, text) => { $(id).textContent = text; setTimeout(() => { $(id).textContent = ""; }, 2500); };

const showFolders = () => { $("foldersBox").hidden = !$("localEnabled").checked; };

async function load() {
  const { token = "", port = 8765, localEnabled = false, localFolders = [] } =
    await browser.storage.local.get(["token", "port", "localEnabled", "localFolders"]);
  $("token").value = token;
  $("port").value = port;
  $("localEnabled").checked = !!localEnabled;
  showFolders();
  $("localFolders").value = localFolders.join("\n");
}
load();

$("copy").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($("token").value); flash("codemsg", "Copied ✓"); }
  catch (e) { $("token").type = "text"; $("token").select(); flash("codemsg", "Press Ctrl+C to copy."); }
});

$("newcode").addEventListener("click", async () => {
  if (!confirm("Make a new connection code? Claude will stop connecting until you give it the new code.")) return;
  const res = await browser.runtime.sendMessage({ type: "new-code" });
  $("token").value = res.token;
  flash("codemsg", "New code made.");
});

$("save").addEventListener("click", async () => {
  const port = parseInt($("port").value, 10) || 8765;
  await browser.storage.local.set({ port });
  flash("msg", "Saved ✓");
});

$("localEnabled").addEventListener("change", async (e) => {
  await browser.storage.local.set({ localEnabled: e.target.checked });
  showFolders();
});
$("saveLocal").addEventListener("click", async () => {
  const folders = $("localFolders").value.split(/\r?\n/).map((s) => s.trim().replace(/[\\/]+$/, "")).filter(Boolean);
  const bad = folders.filter((f) => !/^[a-zA-Z]:[\\/]/.test(f) && !f.startsWith("/"));
  if (bad.length) { flash("localmsg", `Use full paths: ${bad[0]}`); return; }
  await browser.storage.local.set({ localFolders: folders });
  $("localFolders").value = folders.join("\n");
  flash("localmsg", "Saved ✓");
});

browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.localEnabled) { $("localEnabled").checked = !!changes.localEnabled.newValue; showFolders(); }
  if (area === "local" && changes.token) $("token").value = changes.token.newValue || "";
});
