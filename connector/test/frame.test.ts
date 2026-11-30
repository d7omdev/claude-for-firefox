import test from "node:test";
import assert from "node:assert";
import { encode, createDecoder, MAX_TO_FIREFOX, MAX_FROM_FIREFOX } from "../src/lib/frame";

const collect = () => {
  const got: unknown[] = [];
  return { got, push: createDecoder((m) => got.push(m)) };
};

test("encode writes a little-endian length then UTF-8 JSON", () => {
  const buf = encode({ a: "é" });
  const body = Buffer.from('{"a":"é"}');
  assert.strictEqual(buf.readUInt32LE(0), body.length);
  assert.deepStrictEqual(buf.subarray(4), body);
});

test("encode refuses messages over 1 MB", () => {
  assert.throws(() => encode({ big: "x".repeat(MAX_TO_FIREFOX) }), /1 MB/);
});

test("decoder handles partial chunks, one byte at a time", () => {
  const { got, push } = collect();
  const buf = encode({ id: 1, text: "héllo" });
  for (const byte of buf) push(Buffer.from([byte]));
  assert.deepStrictEqual(got, [{ id: 1, text: "héllo" }]);
});

test("decoder handles several frames in one chunk and a split in the middle", () => {
  const { got, push } = collect();
  const all = Buffer.concat([encode({ n: 1 }), encode({ n: 2 }), encode({ n: 3 })]);
  push(all.subarray(0, all.length - 5));
  assert.strictEqual(got.length, 2);
  push(all.subarray(all.length - 5));
  assert.deepStrictEqual(got, [{ n: 1 }, { n: 2 }, { n: 3 }]);
});

test("decoder skips a frame that isn't JSON and keeps going", () => {
  const bad: unknown[] = [];
  const got: unknown[] = [];
  const push = createDecoder((m) => got.push(m), (e) => bad.push(e));
  const junk = Buffer.from("nope");
  const header = Buffer.alloc(4);
  header.writeUInt32LE(junk.length);
  push(Buffer.concat([header, junk, encode({ ok: true })]));
  assert.strictEqual(bad.length, 1);
  assert.deepStrictEqual(got, [{ ok: true }]);
});

test("decoder stops at a frame declared larger than 64 MB", () => {
  const got: unknown[] = [];
  let big = 0;
  const push = createDecoder((m) => got.push(m), () => {}, (n) => { big = n; });
  const header = Buffer.alloc(4);
  header.writeUInt32LE(MAX_FROM_FIREFOX + 1);
  push(header);
  push(encode({ ignored: true }));
  assert.strictEqual(big, MAX_FROM_FIREFOX + 1);
  assert.deepStrictEqual(got, []);
});
