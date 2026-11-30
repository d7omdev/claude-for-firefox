"use strict";
const $ = (id) => document.getElementById(id);

function showStatus(st) {
  const hero = $("hero");
  if (!st) { hero.dataset.state = "off"; $("status").textContent = "Not responding"; $("detail").textContent = ""; return; }
  $("enabled").checked = st.enabled;
  if (!st.enabled) { hero.dataset.state = "off"; $("status").textContent = "Paused"; $("detail").textContent = "Switch on to let Claude in"; }
  else if (st.connected) { hero.dataset.state = "connected"; $("status").textContent = "Connected"; $("detail").textContent = "Claude can use this Firefox"; }
  else { hero.dataset.state = "waiting"; $("status").textContent = "Waiting for Claude…"; $("detail").textContent = "Open Setup & help to connect"; }
  const err = !st.hasToken ? "No connection code yet. Open Setup & help." : st.lastError;
  $("err").textContent = err || "";
  $("err").hidden = !err;
}

function auditItem(e) {
  const li = document.createElement("li");
  const t = document.createElement("span"); t.className = "t"; t.textContent = `${new Date(e.time).toLocaleTimeString()} `;
  const c = document.createElement("span"); c.className = "c"; c.textContent = `${e.cmd} `;
  const s = document.createElement("span"); s.textContent = (e.summary || "") + (e.url ? `  @ ${e.url}` : "");
  li.append(t, c, s);
  return li;
}

async function refresh() {
  showStatus(await browser.runtime.sendMessage({ type: "status" }).catch(() => null));

  const { localEnabled = false, localFolders = [], audit = [] } =
    await browser.storage.local.get(["localEnabled", "localFolders", "audit"]);
  $("localEnabled").checked = !!localEnabled;
  $("localInfo").textContent = localFolders.length ? `${localFolders.length} approved` : "none approved yet";

  const ol = $("audit");
  ol.replaceChildren(...audit.slice(-20).reverse().map(auditItem));
  if (!audit.length) { const li = document.createElement("li"); li.className = "empty"; li.textContent = "No actions yet."; ol.append(li); }
}

$("enabled").addEventListener("change", async (ev) => {
  await browser.storage.local.set({ enabled: ev.target.checked });
  setTimeout(refresh, 300);
});
$("localEnabled").addEventListener("change", async (ev) => {
  await browser.storage.local.set({ localEnabled: ev.target.checked });
  setTimeout(refresh, 200);
});
$("copy").addEventListener("click", async () => {
  const { token = "" } = await browser.storage.local.get("token");
  let note = "No code yet. Open Setup & help.";
  if (token) {
    try { await navigator.clipboard.writeText(setupCommand(token)); note = "Copied. Paste it into a terminal."; }
    catch (e) { note = "Copy failed. Use Setup & help."; }
  }
  $("copied").textContent = note;
  setTimeout(() => { $("copied").textContent = ""; }, 3000);
});
$("opts").addEventListener("click", (e) => { e.preventDefault(); browser.runtime.openOptionsPage(); window.close(); });

refresh();
setInterval(refresh, 1000);
