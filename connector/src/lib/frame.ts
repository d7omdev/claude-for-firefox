// Firefox native messaging: 4-byte little-endian length, then UTF-8 JSON.
export const MAX_TO_FIREFOX = 1024 * 1024;
export const MAX_FROM_FIREFOX = 64 * 1024 * 1024;

export function encode(message: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(message), "utf8");
  if (body.length > MAX_TO_FIREFOX) throw new Error("Message is larger than the 1 MB Firefox accepts from a helper.");
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length);
  return Buffer.concat([header, body]);
}

// Returns push(chunk); onMessage gets each complete decoded frame. Chunks may split or batch frames anywhere.
export function createDecoder(
  onMessage: (message: any) => void,
  onBadFrame: (e: unknown) => void = () => {},
  onTooBig: (size: number) => void = () => {},
): (chunk: Buffer) => void {
  let dead = false;
  let chunks: Buffer[] = [];
  let have = 0;
  let need: number | null = null;

  function take(n: number): Buffer {
    const all = chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks);
    const out = all.subarray(0, n);
    const rest = all.subarray(n);
    chunks = rest.length ? [rest] : [];
    have = rest.length;
    return out;
  }

  return function push(chunk) {
    if (dead) return;
    chunks.push(chunk);
    have += chunk.length;
    for (;;) {
      if (need === null) {
        if (have < 4) return;
        need = take(4).readUInt32LE(0);
        if (need > MAX_FROM_FIREFOX) { dead = true; chunks = []; have = 0; return onTooBig(need); }
      }
      if (have < need) return;
      const body = take(need);
      need = null;
      let message: unknown;
      try { message = JSON.parse(body.toString("utf8")); } catch (e) { onBadFrame(e); continue; }
      onMessage(message);
    }
  };
}
