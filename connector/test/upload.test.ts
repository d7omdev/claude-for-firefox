import test from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { uploadArgs, MAX_TOTAL_BYTES } from "../src/lib/upload";
import { checkArgs, FORWARDED_CMDS, TOOL_MAP } from "../src/lib/tools";
import type { Forwarder } from "../src/lib/link";

const posix = process.platform !== "win32";

function setup(t: test.TestContext, enabled = true, approve = true, uploads = true) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cff-up-")));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const approved = path.join(base, "approved");
  const secret = path.join(base, "secret");
  fs.mkdirSync(path.join(approved, "sub"), { recursive: true });
  fs.mkdirSync(secret);
  fs.writeFileSync(path.join(approved, "a.txt"), "hello");
  fs.writeFileSync(path.join(approved, "sub", "b file.txt"), "xy");
  fs.writeFileSync(path.join(secret, "key"), "private");
  const link: Forwarder = { forward: async () => ({ enabled, uploads, folders: approve ? [approved] : [], port: 4321, key: "k".repeat(32) }) };
  return { base, approved, secret, link };
}

const run = (link: Forwarder, ...paths: string[]) => uploadArgs(link, { ref: "r1", tabId: 3, paths });

test("approved files become local addresses with names and sizes, and no paths are forwarded", async (t) => {
  const { approved, link } = setup(t);
  const out = await run(link, path.join(approved, "a.txt"), path.join(approved, "sub", "b file.txt"));
  assert.deepStrictEqual(out, {
    ref: "r1", tabId: 3,
    files: [
      { url: `http://127.0.0.1:4321/local/${"k".repeat(32)}/0/a.txt`, name: "a.txt", size: 5 },
      { url: `http://127.0.0.1:4321/local/${"k".repeat(32)}/0/sub/b%20file.txt`, name: "b file.txt", size: 2 },
    ],
  });
});

test("refused while local folders are off or nothing is approved, with advice", async (t) => {
  const off = setup(t, false);
  await assert.rejects(run(off.link, path.join(off.approved, "a.txt")), /switched off.*Local folders/);
  const none = setup(t, true, false);
  await assert.rejects(run(none.link, path.join(none.approved, "a.txt")), /No folders are approved.*Options/);
});

test("paths outside the approved folders, including .. tricks, are refused", async (t) => {
  const { approved, secret, link } = setup(t);
  await assert.rejects(run(link, path.join(secret, "key")), /isn't inside a folder you approved.*Options/);
  await assert.rejects(run(link, `${approved}/../secret/key`), /isn't inside a folder you approved/);
  await assert.rejects(run(link, `${approved}/sub/../../secret/key`), /isn't inside a folder you approved/);
  await assert.rejects(run(link, `${approved}-evil/x`), /Couldn't find|isn't inside/);
  await assert.rejects(run(link, path.join(approved, "missing.txt")), /Couldn't find/);
  await assert.rejects(run(link, path.join(approved, "a.txt"), path.join(secret, "key")), /isn't inside/);
});

test("a symlink inside an approved folder that points outside is refused", { skip: !posix }, async (t) => {
  const { approved, secret, link } = setup(t);
  fs.symlinkSync(path.join(secret, "key"), path.join(approved, "link-file"));
  fs.symlinkSync(secret, path.join(approved, "link-dir"));
  await assert.rejects(run(link, path.join(approved, "link-file")), /isn't inside a folder you approved/);
  await assert.rejects(run(link, path.join(approved, "link-dir", "key")), /isn't inside a folder you approved/);
  fs.symlinkSync(path.join(approved, "a.txt"), path.join(approved, "inside"));
  const ok = (await run(link, path.join(approved, "inside"))) as { files: { url: string; name: string }[] };
  assert.match(ok.files[0]!.url, /\/0\/a\.txt$/);
});

test("folders and oversized totals are refused", async (t) => {
  const { approved, link } = setup(t);
  await assert.rejects(run(link, path.join(approved, "sub")), /is a folder/);
  const big = path.join(approved, "big.bin");
  fs.closeSync(fs.openSync(big, "w"));
  fs.truncateSync(big, MAX_TOTAL_BYTES / 2 + 1);
  await assert.rejects(run(link, big, big), /limit is 25 MB/);
  assert.ok(await run(link, big));
});

test("file_upload and read_network_requests schemas", () => {
  const up = TOOL_MAP.get("file_upload")!;
  assert.strictEqual(checkArgs(up, { ref: "r1", paths: ["/a"] }), "");
  assert.match(checkArgs(up, { paths: ["/a"] }), /'ref' is required/);
  assert.match(checkArgs(up, { ref: "r1", paths: [] }), /at least 1/);
  assert.match(checkArgs(up, { ref: "r1", paths: Array(11).fill("/a") }), /at most 10/);
  assert.match(checkArgs(up, { ref: "r1", paths: [1] }), /must be string/);
  assert.match(checkArgs(up, { ref: "r1", paths: ["/a"], base64: "x" }), /unknown argument/);
  const net = TOOL_MAP.get("read_network_requests")!;
  assert.strictEqual(checkArgs(net, { url_contains: "api", type: "xhr", method: "GET", status: "4xx", limit: 10, clear: true }), "");
  assert.match(checkArgs(net, { type: "font" }), /must be one of/);
  assert.match(checkArgs(net, { limit: 501 }), /at most 500/);
  assert.match(checkArgs(net, { headers: true }), /unknown argument/);
  assert.ok(FORWARDED_CMDS.has("file_upload") && FORWARDED_CMDS.has("read_network_requests"));
  assert.strictEqual(net.annotations.readOnlyHint, true);
});

test("uploads need their own switch on top of local folders", async (t) => {
  const { approved, link } = setup(t, true, true, false);
  await assert.rejects(run(link, path.join(approved, "a.txt")), /File uploads are switched off.*Options.*Allow Claude to upload/);
});

test("checkArgs does not read inherited names as properties", () => {
  const tool = TOOL_MAP.get("click")!;
  assert.match(checkArgs(tool, { constructor: 1, x: 1, y: 1 }), /unknown argument 'constructor'/);
  assert.match(checkArgs(TOOL_MAP.get("file_upload")!, { ref: "r", paths: ["/a"], toString: 1 }), /unknown argument 'toString'/);
});

test("the file_upload description tells the model to confirm with the user", () => {
  assert.match(TOOL_MAP.get("file_upload")!.description, /ask the user to confirm/i);
});
