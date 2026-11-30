import { $ } from "./setup";
import { DEFAULT_DIALOG_MODE, isDialogMode } from "./lib/dialog";

const isRootOrHome = (f: string): boolean => /^([a-zA-Z]:)?$|^\/(root|home\/[^/]+|Users\/[^/]+)$|^[a-zA-Z]:[\\/]Users[\\/][^\\/]+$/i.test(f);
const isAbsolute = (f: string): boolean => /^[a-zA-Z]:[\\/]/.test(f) || f.startsWith("/");
const inHiddenFolder = (f: string): boolean => f.split(/[\\/]/).some((s) => s.startsWith(".") && s !== "." && s !== "..");

const middleEllipsis = (s: string, max = 46): string => (s.length <= max ? s : `${s.slice(0, 18)}…${s.slice(-(max - 19))}`);

const enabledBox = $<HTMLInputElement>("localEnabled");
const uploadsBox = $<HTMLInputElement>("uploadsEnabled");
const list = $("folderList");
const addForm = $<HTMLFormElement>("addForm");
const addOpen = $<HTMLButtonElement>("addOpen");
const input = $<HTMLInputElement>("folderInput");
const fieldMsg = $("fieldMsg");
const saved = $("saved");

let folders: string[] = [];
let savedTimer: ReturnType<typeof setTimeout> | undefined;

function syncEnabled(): void {
  const on = enabledBox.checked;
  $("foldersBox").hidden = !on;
  uploadsBox.disabled = !on;
  $("uploadsRow").classList.toggle("disabled", !on);
  $("uploadsHint").hidden = on;
  if (!on) closeForm();
}

function folderRow(path: string): HTMLLIElement {
  const li = document.createElement("li");
  li.className = "folder";
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [k, v] of Object.entries({ width: "18", height: "18", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) icon.setAttribute(k, v);
  const shape = document.createElementNS("http://www.w3.org/2000/svg", "path");
  shape.setAttribute("d", "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z");
  icon.append(shape);
  const code = document.createElement("code");
  code.textContent = middleEllipsis(path);
  code.title = path;
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "icon-btn";
  remove.setAttribute("aria-label", `Remove ${path}`);
  remove.title = "Remove";
  remove.textContent = "×";
  remove.addEventListener("click", () => { void save(folders.filter((f) => f !== path)); });
  li.append(icon, code, remove);
  return li;
}

function render(): void {
  list.replaceChildren(...folders.map(folderRow));
  list.hidden = folders.length === 0;
  $("folderEmpty").hidden = folders.length > 0;
}

async function save(next: string[]): Promise<void> {
  await browser.storage.local.set({ localFolders: next });
  folders = next;
  render();
  saved.textContent = "Saved";
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => { saved.textContent = ""; }, 2000);
}

function showMessage(text: string, warn = false): void {
  fieldMsg.textContent = text;
  fieldMsg.classList.toggle("warn", warn);
  input.setAttribute("aria-invalid", String(!!text && !warn));
}

function openForm(): void {
  addForm.hidden = false;
  addOpen.hidden = true;
  addOpen.setAttribute("aria-expanded", "true");
  input.focus();
}

function closeForm(): void {
  const wasOpen = !addForm.hidden;
  addForm.hidden = true;
  addOpen.hidden = false;
  addOpen.setAttribute("aria-expanded", "false");
  input.value = "";
  showMessage("");
  if (wasOpen) addOpen.focus();
}

async function submit(): Promise<void> {
  const path = input.value.trim().replace(/[\\/]+$/, "");
  if (!path) { showMessage("Enter a folder path."); return; }
  if (!isAbsolute(path)) { showMessage("Use a full path that starts with / (or a drive letter)."); return; }
  if (isRootOrHome(path)) { showMessage("Too broad. Pick a project folder instead."); return; }
  if (folders.includes(path)) { showMessage("That folder is already in the list."); return; }
  const hidden = inHiddenFolder(path);
  await save([...folders, path]);
  if (hidden) {
    input.value = "";
    showMessage(`Added. Warning: ${path} is inside a hidden folder that may hold secrets.`, true);
    input.focus();
  } else {
    closeForm();
  }
}

addOpen.addEventListener("click", openForm);
$("addCancel").addEventListener("click", closeForm);
addForm.addEventListener("submit", (e) => { e.preventDefault(); void submit(); });
addForm.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); closeForm(); } });
input.addEventListener("input", () => { if (!fieldMsg.classList.contains("warn")) showMessage(""); });

async function load(): Promise<void> {
  const { localEnabled = false, localFolders = [], uploadsEnabled = false } = (await browser.storage.local.get(["localEnabled", "localFolders", "uploadsEnabled"])) as { localEnabled?: boolean; localFolders?: string[]; uploadsEnabled?: boolean };
  enabledBox.checked = !!localEnabled;
  uploadsBox.checked = !!uploadsEnabled;
  folders = localFolders;
  syncEnabled();
  render();
}
void load();

enabledBox.addEventListener("change", async () => {
  await browser.storage.local.set({ localEnabled: enabledBox.checked });
  syncEnabled();
});
uploadsBox.addEventListener("change", () => { browser.storage.local.set({ uploadsEnabled: uploadsBox.checked }); });

browser.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.localEnabled) { enabledBox.checked = !!changes.localEnabled.newValue; syncEnabled(); }
  if (changes.localFolders) { folders = (changes.localFolders.newValue as string[] | undefined) ?? []; render(); }
});

const askBox = $<HTMLInputElement>("askBeforeActing");
browser.storage.local.get("askBeforeActing").then(({ askBeforeActing }) => { askBox.checked = askBeforeActing !== false; });
askBox.addEventListener("change", () => { browser.storage.local.set({ askBeforeActing: askBox.checked }); });

const modeInputs = document.querySelectorAll<HTMLInputElement>("input[name=dialogMode]");
browser.storage.local.get("dialogMode").then(({ dialogMode }) => {
  const mode = isDialogMode(dialogMode) ? dialogMode : DEFAULT_DIALOG_MODE;
  for (const i of modeInputs) i.checked = i.value === mode;
});
for (const i of modeInputs) i.addEventListener("change", () => { if (i.checked) browser.storage.local.set({ dialogMode: i.value }); });
