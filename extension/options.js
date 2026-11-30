"use strict";
const $ = (id) => document.getElementById(id);
const flash = (id, text, ms = 2500) => { $(id).textContent = text; setTimeout(() => { $(id).textContent = ""; }, ms); };

const isRootOrHome = (f) => /^([a-zA-Z]:)?$|^\/(root|home\/[^/]+|Users\/[^/]+)$|^[a-zA-Z]:[\\/]Users[\\/][^\\/]+$/i.test(f);

const showFolders = () => { $("foldersBox").hidden = !$("localEnabled").checked; };

async function load() {
  const { localEnabled = false, localFolders = [] } = await browser.storage.local.get(["localEnabled", "localFolders"]);
  $("localEnabled").checked = !!localEnabled;
  showFolders();
  $("localFolders").value = localFolders.join("\n");
}
load();

$("localEnabled").addEventListener("change", async (e) => {
  await browser.storage.local.set({ localEnabled: e.target.checked });
  showFolders();
});
$("saveLocal").addEventListener("click", async () => {
  const folders = $("localFolders").value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).map((s) => s.replace(/[\\/]+$/, ""));
  const tooBroad = folders.find(isRootOrHome);
  if (tooBroad !== undefined) { flash("localmsg", `Too broad, pick a project folder instead: ${tooBroad || "/"}`); return; }
  const bad = folders.filter((f) => !/^[a-zA-Z]:[\\/]/.test(f) && !f.startsWith("/"));
  if (bad.length) { flash("localmsg", `Use full paths: ${bad[0]}`); return; }
  await browser.storage.local.set({ localFolders: folders });
  $("localFolders").value = folders.join("\n");
  const hidden = folders.find((f) => f.split(/[\\/]/).some((s) => s.startsWith(".") && s !== "." && s !== ".."));
  flash("localmsg", hidden ? `Saved. Warning: ${hidden} is inside a hidden folder that may hold secrets.` : "Saved ✓", hidden ? 7000 : 2500);
});

browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.localEnabled) { $("localEnabled").checked = !!changes.localEnabled.newValue; showFolders(); }
});
