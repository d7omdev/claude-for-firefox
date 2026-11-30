import { test, expect } from "bun:test";
import { isLocalFileUrl, loadUploads, uploadProblem, uploadSummary, formatSize, MAX_UPLOAD_TOTAL } from "../src/lib/upload";

const KEY = "a".repeat(32);
const url = (rel: string): string => `http://127.0.0.1:4321/local/${KEY}/0/${rel}`;
const respond = (body: BlobPart, type = "application/pdf", status = 200) => async () => new Response(new Blob([body]), { status, headers: { "Content-Type": type } });

test("only the keyed local server address is accepted", () => {
  expect(isLocalFileUrl(url("a.pdf"))).toBe(true);
  for (const bad of ["http://127.0.0.1:4321/local/short/0/a", "http://localhost:4321/local/" + KEY + "/0/a", "https://127.0.0.1:1/local/" + KEY + "/0/a",
    "http://127.0.0.1:4321@evil.test/local/" + KEY + "/0/a", "http://127.0.0.1:4321/other/" + KEY + "/0/a", 5, undefined]) {
    expect(isLocalFileUrl(bad)).toBe(false);
  }
});

test("files are fetched without redirects and carry their bytes and type", async () => {
  let init: RequestInit | undefined;
  const fetchFn = (async (_u: string, i?: RequestInit) => { init = i; return respond(new Uint8Array([1, 2, 3]))(); }) as unknown as typeof fetch;
  const [f] = await loadUploads([{ url: url("a.pdf"), name: "../a.pdf" }], fetchFn);
  expect(init?.redirect).toBe("error");
  expect(f!.name).toBe(".._a.pdf");
  expect(f!.type).toBe("application/pdf");
  expect(f!.bytes.byteLength).toBe(3);
  const [g] = await loadUploads([{ url: url("x.bin"), name: "x.bin" }], respond(new Uint8Array(1), "application/octet-stream") as unknown as typeof fetch);
  expect(g!.type).toBe("");
});

test("bad urls, failures and oversized totals are refused", async () => {
  const ok = respond(new Uint8Array(1)) as unknown as typeof fetch;
  await expect(loadUploads([{ url: "https://evil.test/x", name: "x" }], ok)).rejects.toThrow(/local folders server/);
  await expect(loadUploads([], ok)).rejects.toThrow(/at least one/);
  await expect(loadUploads([{ url: url("a"), name: "a" }], respond(new Uint8Array(1), "x", 403) as unknown as typeof fetch)).rejects.toThrow(/403/);
  const big = respond(new Uint8Array(MAX_UPLOAD_TOTAL / 2 + 1)) as unknown as typeof fetch;
  await expect(loadUploads([{ url: url("a"), name: "a" }, { url: url("b"), name: "b" }], big)).rejects.toThrow(/25 MB/);
});

test("target checks and summary", () => {
  const file = { tag: "INPUT", type: "file", disabled: false, multiple: false };
  expect(uploadProblem(file, 1)).toBe("");
  expect(uploadProblem(file, 2)).toMatch(/only one file/);
  expect(uploadProblem({ ...file, multiple: true }, 2)).toBe("");
  expect(uploadProblem({ ...file, disabled: true }, 1)).toMatch(/disabled/);
  expect(uploadProblem({ ...file, type: "text" }, 1)).toMatch(/isn't a file input/);
  expect(uploadProblem({ ...file, tag: "DIV" }, 1)).toMatch(/isn't a file input/);
  expect(formatSize(3 * 1024 * 1024)).toBe("3.0 MB");
  const files = [{ name: "a.pdf", type: "", bytes: new ArrayBuffer(412 * 1024) }, { name: "b.png", type: "", bytes: new ArrayBuffer(10) }];
  expect(uploadSummary("Attachments", files)).toBe('set 2 files on file input "Attachments": a.pdf (412 KB), b.png (10 bytes)');
  expect(formatSize(13)).toBe("13 bytes");
});
