import crypto from "node:crypto";

// Only plain web addresses may be opened. Other schemes (calculator:, ms-settings:, search-ms:, vscode:, file:,
// view-source:, moz-extension:, data:, javascript:, UNC paths...) could hand off to other programs or privileged pages.
export function normalizeWebUrl(input: unknown): string | null {
  const s = String(input || "").trim();
  if (!s || s.includes("\\") || s.startsWith("//") || /[\u0000- \u007f]/.test(s)) return null;
  let candidate = s;
  if (!/^https?:\/\//i.test(s)) {
    // "example.com" or "localhost:3000/x" get https://; anything with another scheme is refused
    if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[a-z0-9.-]+:\d+(\/|$)/i.test(s)) return null;
    candidate = `https://${s}`;
  }
  let u: URL;
  try { u = new URL(candidate); } catch { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.username || u.password) return null; // user:pass@host addresses are a phishing pattern
  return u.href;
}

// scheme + host + port with one leading "www." dropped; the add-on computes the same form for the tab it acts on.
export function originOf(url: unknown): string | undefined {
  if (typeof url !== "string") return undefined;
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return undefined;
    return `${u.protocol}//${u.hostname.toLowerCase().replace(/^www\./, "")}${u.port ? `:${u.port}` : ""}`;
  } catch { return undefined; }
}

export const isHistoryStep = (url: unknown): boolean => /^(back|forward)$/i.test(String(url).trim());

export function sameMajorMinor(a: string, b: string): boolean {
  const head = (v: string) => String(v).split(".").slice(0, 2).map((n) => parseInt(n, 10));
  const [x, y] = [head(a), head(b)];
  return x.length === 2 && y.length === 2 && x.every((n, i) => Number.isInteger(n) && n === y[i]);
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
