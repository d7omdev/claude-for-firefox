"use strict";
const net = require("node:net");
const crypto = require("node:crypto");
const { EventEmitter } = require("node:events");

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_PAYLOAD = 64 * 1024 * 1024; // after login (screenshots can be large)
const PREAUTH_MAX_PAYLOAD = 8 * 1024; // before login: the challenge/hello messages are tiny


class WsConn extends EventEmitter {
  constructor(socket, isClient) {
    super();
    this.socket = socket;
    this.isClient = isClient; // clients mask what they send
    this.maxPayload = isClient ? MAX_PAYLOAD : PREAUTH_MAX_PAYLOAD; // raised once the peer has logged in
    this.chunks = []; // incoming data, joined once per frame instead of on every chunk
    this.buffered = 0;
    this.frags = [];
    this.fragBytes = 0;
    this.readyState = 1; // 1 open, 2 closing, 3 closed
    this.closeCode = 1006;
    socket.on("data", (d) => this.onData(d));
    // Upgraded HTTP sockets are half-open capable: the peer hanging up fires "end", not "close".
    socket.on("end", () => { this.onClosed(); socket.end(); });
    socket.on("close", () => this.onClosed());
    socket.on("error", () => {});
  }

  send(text) {
    if (this.readyState === 1) this.writeFrame(0x1, Buffer.from(text, "utf8"));
  }

  close(code = 1000) {
    if (this.readyState !== 1) return;
    const p = Buffer.alloc(2);
    p.writeUInt16BE(code, 0);
    this.writeFrame(0x8, p);
    this.readyState = 2;
    this.closeCode = code;
    this.socket.end();
    setTimeout(() => this.socket.destroy(), 1000).unref();
  }

  writeFrame(opcode, payload) {
    if (this.socket.destroyed) return;
    const len = payload.length;
    const maskBit = this.isClient ? 0x80 : 0;
    let header;
    if (len < 126) {
      header = Buffer.alloc(2);
      header[1] = maskBit | len;
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[1] = maskBit | 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[1] = maskBit | 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    header[0] = 0x80 | opcode;
    if (!this.isClient) {
      this.socket.write(Buffer.concat([header, payload]));
      return;
    }
    const mask = crypto.randomBytes(4);
    const body = Buffer.alloc(len);
    for (let i = 0; i < len; i++) body[i] = payload[i] ^ mask[i & 3];
    this.socket.write(Buffer.concat([header, mask, body]));
  }

  // Join the first n buffered bytes into one Buffer, keeping the rest queued.
  take(n) {
    const all = this.chunks.length === 1 ? this.chunks[0] : Buffer.concat(this.chunks, this.buffered);
    const rest = all.subarray(n);
    this.chunks = rest.length ? [rest] : [];
    this.buffered = rest.length;
    return all.subarray(0, n);
  }

  peek(n) {
    if (this.chunks[0].length >= n) return this.chunks[0];
    return Buffer.concat(this.chunks, Math.min(this.buffered, Math.max(n, 14)));
  }

  onData(chunk) {
    if (this.readyState === 3) return;
    this.chunks.push(chunk);
    this.buffered += chunk.length;
    for (;;) {
      if (this.buffered < 2) return;
      const head = this.peek(14);
      const b0 = head[0];
      const b1 = head[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let off = 2;
      if (len === 126) {
        if (this.buffered < 4) return;
        len = head.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (this.buffered < 10) return;
        const big = head.readBigUInt64BE(2);
        if (big > BigInt(this.maxPayload)) return this.close(1009);
        len = Number(big);
        off = 10;
      }
      if (len > this.maxPayload) return this.close(1009);
      if (!this.isClient && !masked) return this.close(1002); // browsers must mask frames sent to a server
      const maskLen = masked ? 4 : 0;
      if (this.buffered < off + maskLen + len) return;
      const frame = this.take(off + maskLen + len);
      let payload;
      if (masked) {
        const m = frame.subarray(off, off + 4);
        const src = frame.subarray(off + 4, off + 4 + len);
        payload = Buffer.alloc(len);
        for (let i = 0; i < len; i++) payload[i] = src[i] ^ m[i & 3];
      } else {
        payload = Buffer.from(frame.subarray(off, off + len));
      }

      if (opcode === 0x8) {
        this.closeCode = payload.length >= 2 ? payload.readUInt16BE(0) : 1005;
        if (this.readyState === 1) this.writeFrame(0x8, payload.subarray(0, 2));
        this.socket.end();
        setTimeout(() => this.socket.destroy(), 1000).unref();
        this.onClosed(); // the peer has said goodbye: treat the connection as closed now, not when TCP finishes
        return;
      }
      if (opcode === 0x9) { this.writeFrame(0xa, payload); continue; } // ping -> pong
      if (opcode === 0xa) continue; // pong
      if (opcode === 0x1 || opcode === 0x2) {
        this.frags = [payload];
        this.fragBytes = payload.length;
      } else if (opcode === 0x0) {
        this.frags.push(payload);
        this.fragBytes += payload.length;
        if (this.fragBytes > this.maxPayload) return this.close(1009);
      } else {
        return this.close(1002);
      }
      if (fin) {
        const text = Buffer.concat(this.frags).toString("utf8");
        this.frags = [];
        this.fragBytes = 0;
        this.emit("message", text);
      }
    }
  }

  onClosed() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.emit("close", this.closeCode);
  }
}

// Connect to the primary bridge on this computer (127.0.0.1, port PORT) as a WebSocket client (used by relay copies).
function wsConnect(port, callback) {
  const sock = net.connect(port, "127.0.0.1");
  const handshakeNonce = crypto.randomBytes(16).toString("base64");
  const expected = crypto.createHash("sha1").update(handshakeNonce + WS_GUID).digest("base64");
  let head = Buffer.alloc(0);
  let settled = false;
  const finish = (err, ws) => {
    if (settled) return;
    settled = true;
    callback(err, ws);
  };
  sock.on("connect", () => {
    sock.write(
      `GET / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
        `Sec-WebSocket-Key: ${handshakeNonce}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
    );
  });
  const onHandshake = (d) => {
    head = Buffer.concat([head, d]);
    const end = head.indexOf("\r\n\r\n");
    if (end < 0) return;
    sock.removeListener("data", onHandshake);
    const response = head.subarray(0, end).toString("latin1");
    const rest = head.subarray(end + 4);
    if (!/^HTTP\/1\.1 101/.test(response) || !response.includes(expected)) {
      sock.destroy();
      return finish(new Error("WebSocket handshake refused"));
    }
    const ws = new WsConn(sock, true);
    finish(null, ws);
    if (rest.length) ws.onData(rest);
  };
  sock.on("data", onHandshake);
  sock.on("error", (e) => finish(e));
  sock.on("close", () => finish(new Error("connection closed during handshake")));
}

module.exports = { WsConn, wsConnect, WS_GUID, MAX_PAYLOAD };
