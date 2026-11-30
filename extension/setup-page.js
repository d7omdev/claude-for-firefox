"use strict";
const $ = (id) => document.getElementById(id);

const BUILDERS = { command: setupCommand, prompt: setupPrompt, json: setupJson };

const EXAMPLES = [
  "Open Wikipedia in Firefox and summarise today's featured article.",
  "Look through my open tabs and tell me which shop has the cheapest price for the thing I'm comparing.",
  "Fill in the form on this page with my name, email and address. Show me before you submit anything.",
  "Go to my inbox tab and list the emails from this week that need a reply.",
];

let token = "";

const MASK_SLOT = "CODE";

function render() {
  const mask = token ? maskCode(token) : "…";
  for (const el of document.querySelectorAll("[data-show]")) el.textContent = BUILDERS[el.dataset.show](MASK_SLOT).replace(MASK_SLOT, mask);
  for (const b of document.querySelectorAll("[data-build]")) b.disabled = !token;
}

async function copyFrom(button) {
  const text = button.dataset.build ? BUILDERS[button.dataset.build](token) : button.dataset.text;
  const label = button.textContent;
  let note = "Copied.";
  try {
    await navigator.clipboard.writeText(text);
  } catch (e) {
    const pre = button.previousElementSibling;
    if (pre) getSelection().selectAllChildren(pre);
    note = "Copy didn't work. The text is selected: press Ctrl+C (Cmd+C on Mac).";
  }
  $("live").textContent = note;
  button.textContent = note === "Copied." ? "Copied ✓" : "Press Ctrl+C";
  button.classList.toggle("done", note === "Copied.");
  setTimeout(() => { button.textContent = label; button.classList.remove("done"); }, 2500);
}

function renderExamples() {
  for (const text of EXAMPLES) {
    const li = document.createElement("li");
    const q = document.createElement("q");
    q.textContent = text;
    const b = document.createElement("button");
    b.className = "btn";
    b.type = "button";
    b.textContent = "Copy";
    b.dataset.text = text;
    li.append(q, b);
    $("prompts").append(li);
  }
}

function view(st) {
  if (!st) return { state: "waiting", title: "Waiting for Claude…", sub: "Copy the message below into Claude Code. This page updates by itself." };
  if (!st.enabled) return { state: "paused", title: "Paused", sub: "Claude for Firefox is switched off, so Claude can't reach your browser." };
  if (st.connected) return { state: "connected", title: "Connected ✓", sub: "Claude can now use your Firefox. Try one of the ideas below." };
  return { state: "waiting", title: "Waiting for Claude…", sub: "Copy the message below into Claude Code. This page updates by itself.", err: st.lastError };
}

async function refreshStatus() {
  const st = await browser.runtime.sendMessage({ type: "status" }).catch(() => null);
  const v = view(st);
  document.body.dataset.state = v.state;
  $("status-title").textContent = v.title;
  $("status-sub").textContent = v.sub;
  $("status-err").textContent = v.err || "";
  $("status-err").hidden = !v.err;
  $("resume").hidden = v.state !== "paused";
  $("try").hidden = v.state !== "connected";
}

$("resume").addEventListener("click", async () => {
  await browser.storage.local.set({ enabled: true });
  setTimeout(refreshStatus, 300);
});

$("newcode").addEventListener("click", async () => {
  if (!confirm("Make a new connection code? Claude will stop connecting until you copy the message again with the new code.")) return;
  await browser.runtime.sendMessage({ type: "new-code" });
  $("newcode-msg").textContent = "New code made. Now copy the message again.";
});

$("another").addEventListener("click", () => {
  const other = $("other");
  other.classList.add("shown");
  other.open = true;
  $("another").hidden = true;
  other.scrollIntoView({ block: "nearest" });
});

document.addEventListener("click", (e) => {
  const b = e.target.closest("button[data-build], button[data-text]");
  if (b) copyFrom(b);
});

browser.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.token) { token = changes.token.newValue || ""; render(); }
  if (changes.enabled) refreshStatus();
});

(async () => {
  renderExamples();
  ({ token = "" } = await browser.storage.local.get("token"));
  render();
  refreshStatus();
  setInterval(refreshStatus, 1000);
})();
