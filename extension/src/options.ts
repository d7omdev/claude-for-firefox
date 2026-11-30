import { $ } from "./setup";
import { isDialogMode } from "./lib/dialog";

const flash = (id: string, text: string, ms = 2500): void => { $(id).textContent = text; setTimeout(() => { $(id).textContent = ""; }, ms); };

const isRootOrHome = (f: string): boolean => /^([a-zA-Z]:)?$|^\/(root|home\/[^/]+|Users\/[^/]+)$|^[a-zA-Z]:[\\/]Users[\\/][^\\/]+$/i.test(f);

const enabledBox = $<HTMLInputElement>("localEnabled");
const foldersArea = $<HTMLTextAreaElement>("localFolders");
const showFolders = (): void => { $("foldersBox").hidden = !enabledBox.checked; };

async function load(): Promise<void> {
  const { localEnabled = false, localFolders = [] } = (await browser.storage.local.get(["localEnabled", "localFolders"])) as { localEnabled?: boolean; localFolders?: string[] };
  enabledBox.checked = !!localEnabled;
  showFolders();
  foldersArea.value = localFolders.join("\n");
}
load();

enabledBox.addEventListener("change", async (e) => {
  await browser.storage.local.set({ localEnabled: (e.target as HTMLInputElement).checked });
  showFolders();
});
$("saveLocal").addEventListener("click", async () => {
  const folders = foldersArea.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).map((s) => s.replace(/[\\/]+$/, ""));
  const tooBroad = folders.find(isRootOrHome);
  if (tooBroad !== undefined) { flash("localmsg", `Too broad, pick a project folder instead: ${tooBroad || "/"}`); return; }
  const bad = folders.filter((f) => !/^[a-zA-Z]:[\\/]/.test(f) && !f.startsWith("/"));
  if (bad.length) { flash("localmsg", `Use full paths: ${bad[0]}`); return; }
  await browser.storage.local.set({ localFolders: folders });
  foldersArea.value = folders.join("\n");
  const hidden = folders.find((f) => f.split(/[\\/]/).some((s) => s.startsWith(".") && s !== "." && s !== ".."));
  flash("localmsg", hidden ? `Saved. Warning: ${hidden} is inside a hidden folder that may hold secrets.` : "Saved ✓", hidden ? 7000 : 2500);
});

browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.localEnabled) { enabledBox.checked = !!changes.localEnabled.newValue; showFolders(); }
});

const modeInputs = document.querySelectorAll<HTMLInputElement>("input[name=dialogMode]");
browser.storage.local.get("dialogMode").then(({ dialogMode }) => {
  const mode = isDialogMode(dialogMode) ? dialogMode : "accept";
  for (const input of modeInputs) input.checked = input.value === mode;
});
for (const input of modeInputs) input.addEventListener("change", () => { if (input.checked) browser.storage.local.set({ dialogMode: input.value }); });
