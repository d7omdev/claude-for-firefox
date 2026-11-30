"use strict";
const crypto = require("node:crypto");

const CODE_PATTERN = /^[A-Za-z0-9_-]{16,256}$/;

// Only plain web addresses may be opened. Other schemes (calculator:, ms-settings:, search-ms:, vscode:, file:,
// view-source:, moz-extension:, data:, javascript:, UNC paths...) could hand off to other programs or privileged pages.
function normalizeWebUrl(input) {
  const s = String(input || "").trim();
  if (!s || s.includes("\\") || s.startsWith("//") || /[\u0000- \u007f]/.test(s)) return null;
  let candidate = s;
  if (!/^https?:\/\//i.test(s)) {
    // "example.com" or "localhost:3000/x" get https://; anything with another scheme is refused
    if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[a-z0-9.-]+:\d+(\/|$)/i.test(s)) return null;
    candidate = `https://${s}`;
  }
  let u;
  try { u = new URL(candidate); } catch { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.username || u.password) return null; // user:pass@host addresses are a phishing pattern
  return u.href;
}

function sameMajorMinor(a, b) {
  const head = (v) => String(v).split(".").slice(0, 2).map((n) => parseInt(n, 10));
  const [x, y] = [head(a), head(b)];
  return x.length === 2 && y.length === 2 && x.every((n, i) => Number.isInteger(n) && n === y[i]);
}

function hmac(code, text) {
  return crypto.createHmac("sha256", code).update(text).digest("hex");
}

function safeEqual(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = { CODE_PATTERN, normalizeWebUrl, sameMajorMinor, hmac, safeEqual, sleep };
