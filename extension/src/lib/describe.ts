// Formats console arguments without running page code: own data properties only, accessors print as [getter].
const MAX_DEPTH = 3;
const MAX_ITEMS = 100;
const STACK_LINES = 10;

export const DESCRIBE_BUDGET = 2000;

interface Budget { left: number }

const tagOf = (v: unknown): string => { try { return Object.prototype.toString.call(v).slice(8, -1); } catch { return "Object"; } };
const isErrorTag = (t: string): boolean => t === "DOMException" || t.endsWith("Error");

function take(b: Budget, s: string): string {
  if (b.left <= 0) return "";
  if (s.length > b.left) { const cut = s.slice(0, b.left); b.left = 0; return `${cut}…`; }
  b.left -= s.length;
  return s;
}

function dataValue(o: object, k: string): { getter: boolean; value?: unknown } {
  try {
    const d = Object.getOwnPropertyDescriptor(o, k);
    if (!d) return { getter: false };
    return "value" in d ? { getter: false, value: d.value } : { getter: true };
  } catch { return { getter: true }; }
}

// name is inherited and stack is a native accessor, so both are read directly; these two are safe through Xrays.
function errorString(e: object, k: string): string {
  try { const v = (e as Record<string, unknown>)[k]; return typeof v === "string" ? v : ""; } catch { return ""; }
}

export function errorText(e: object): string {
  const head = [errorString(e, "name") || "Error", errorString(e, "message")].filter(Boolean).join(": ");
  const lines = errorString(e, "stack").split("\n").map((l) => l.trim()).filter(Boolean);
  const frames = lines.filter((l) => /^\S*@|^at /.test(l));
  return [head, ...frames.slice(0, STACK_LINES).map((l) => `    ${l}`)].join("\n");
}

function walk(v: unknown, depth: number, seen: object[], b: Budget): string {
  if (b.left <= 0) return "";
  switch (typeof v) {
    case "string": return JSON.stringify(v);
    case "number": case "boolean": case "undefined": return String(v);
    case "bigint": return `${v}n`;
    case "symbol": return v.toString();
    case "function": { const n = dataValue(v, "name").value; return `[Function${typeof n === "string" && n ? ` ${n}` : ""}]`; }
  }
  if (v === null) return "null";
  const o = v as object;
  if (seen.includes(o)) return "[Circular]";
  const tag = tagOf(o);
  if (isErrorTag(tag)) return errorText(o);
  if (tag === "Date") { try { return Date.prototype.toISOString.call(o); } catch { return "Invalid Date"; } }
  if (depth >= MAX_DEPTH) return Array.isArray(o) ? `[Array(${dataValue(o, "length").value ?? "?"})]` : `[${tag}]`;
  seen.push(o);
  try {
    if (Array.isArray(o)) {
      const len = Number(dataValue(o, "length").value) || 0;
      const parts: string[] = [];
      for (let i = 0; i < Math.min(len, MAX_ITEMS) && b.left > 0; i++) {
        const d = dataValue(o, String(i));
        parts.push(d.getter ? "[getter]" : take(b, walk(d.value, depth + 1, seen, b)));
      }
      if (len > MAX_ITEMS) parts.push(`… ${len - MAX_ITEMS} more`);
      return `[${parts.join(", ")}]`;
    }
    let keys: string[] = [];
    try { keys = Object.keys(o); } catch { /* exotic object: print it empty */ }
    const parts: string[] = [];
    for (const k of keys.slice(0, MAX_ITEMS)) {
      if (b.left <= 0) break;
      const d = dataValue(o, k);
      parts.push(`${JSON.stringify(k)}:${d.getter ? "[getter]" : take(b, walk(d.value, depth + 1, seen, b))}`);
    }
    if (keys.length > MAX_ITEMS) parts.push(`… ${keys.length - MAX_ITEMS} more`);
    const body = `{${parts.join(",")}}`;
    return tag === "Object" ? body : `${tag} ${body}`;
  } finally {
    seen.pop();
  }
}

export function describeArgs(args: readonly unknown[], budget = DESCRIBE_BUDGET): string {
  const b: Budget = { left: budget };
  const out: string[] = [];
  for (const a of args) {
    if (b.left <= 0) { out.push("…"); break; }
    out.push(take(b, typeof a === "string" ? a : walk(a, 0, [], b)));
  }
  return out.join(" ");
}
