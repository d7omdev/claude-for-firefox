import { redact } from "./redact";
import { clip } from "./console-report";

const SECRET_NAME = /token|key|secret|sig|auth|code|session|sid|pass|otp|state|nonce|jwt|access|refresh|credential/i;

const RAW_MAX = 4000;

const decoded = (s: string): string => { try { return decodeURIComponent(s); } catch { return s; } };

function redactPairs(raw: string): string {
  return raw.split("&").map((pair) => {
    const eq = pair.indexOf("=");
    if (eq < 0) return redact(pair);
    const name = pair.slice(0, eq);
    return SECRET_NAME.test(decoded(name)) ? `${name}=[redacted]` : redact(pair);
  }).join("&");
}

// Request URLs are stored for Claude to read, so credentials in them must not be.
export function redactUrl(full: string): string {
  const scheme = /^(data|blob):/i.exec(full);
  if (scheme) return `${scheme[1]!.toLowerCase()}: (${full.length} chars)`;
  const raw = full.length > RAW_MAX ? full.slice(0, RAW_MAX) : full;
  let u: URL;
  try { u = new URL(raw); } catch { return clip(redact(raw), 2000); }
  u.username = "";
  u.password = "";
  const { search, hash } = u;
  u.search = "";
  u.hash = "";
  const query = search.length > 1 ? `?${redactPairs(search.slice(1))}` : "";
  const fragment = hash.length > 1 ? `#${hash.includes("=") ? redactPairs(hash.slice(1)) : redact(hash.slice(1))}` : "";
  return clip(redact(u.href) + query + fragment, 2000);
}
