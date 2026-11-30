export const MAX_UPLOAD_TOTAL = 25 * 1024 * 1024;

export interface UploadFile { name: string; type: string; bytes: ArrayBuffer }

const LOCAL_FILE = /^http:\/\/127\.0\.0\.1:\d{1,5}\/local\/[0-9a-f]{32}\/\d+\//;

export const isLocalFileUrl = (url: unknown): url is string => typeof url === "string" && LOCAL_FILE.test(url);

export function formatSize(n: number): string {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} bytes`;
}

const cleanName = (n: string): string => n.replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 255) || "file";

// Only the helper's own keyed address is fetched, and redirects are refused, so this can't be aimed elsewhere.
export async function loadUploads(files: unknown, fetchFn: typeof fetch = fetch): Promise<UploadFile[]> {
  if (!Array.isArray(files) || !files.length) throw new Error("file_upload needs at least one file.");
  const out: UploadFile[] = [];
  let total = 0;
  for (const f of files as { url?: unknown; name?: unknown }[]) {
    if (!isLocalFileUrl(f?.url)) throw new Error("file_upload only reads files from the local folders server.");
    const res = await fetchFn(f.url, { redirect: "error", cache: "no-store" });
    if (!res.ok) throw new Error(`Couldn't read the file (${res.status}). Check that Local folders is still on.`);
    const bytes = await res.arrayBuffer();
    total += bytes.byteLength;
    if (total > MAX_UPLOAD_TOTAL) throw new Error(`Files total more than ${MAX_UPLOAD_TOTAL / 1024 / 1024} MB.`);
    const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim();
    out.push({ name: cleanName(String(f.name ?? "")), type: type === "application/octet-stream" ? "" : type, bytes });
  }
  return out;
}

export interface InputInfo { tag: string; type: string; disabled: boolean; multiple: boolean }

export function uploadProblem(el: InputInfo, count: number): string {
  if (el.tag !== "INPUT" || el.type !== "file") return "That element isn't a file input. Use read_page or find and pass the ref of the input listed as textbox[file].";
  if (el.disabled) return "That file input is disabled.";
  if (count > 1 && !el.multiple) return "That file input accepts only one file; pass a single path.";
  return "";
}

export const uploadSummary = (label: string, files: readonly UploadFile[]): string =>
  `set ${files.length} file${files.length > 1 ? "s" : ""} on file input${label ? ` "${label}"` : ""}: ${files.map((f) => `${f.name} (${formatSize(f.bytes.byteLength)})`).join(", ")}`;
