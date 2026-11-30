import net from "node:net";
import { endpoint, readToken } from "./paths";
import { NOT_CONNECTED } from "./messages";
import { MAX_LINE } from "./config";
import { askWaitMs } from "./tools";

const CALL_TIMEOUT_MS = 40_000;

export interface Forwarder {
  forward(cmd: string, args: Record<string, unknown>): Promise<unknown>;
}

interface Pending {
  sock: net.Socket;
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: NodeJS.Timeout;
}

// Connection from this MCP server to the native host. Opened lazily on each call, so it also works when Firefox
// is started after Claude. The first line sent is the hello carrying the install-time token.
export const link = {
  sock: null as net.Socket | null,
  connecting: null as Promise<net.Socket> | null,
  pending: new Map<number, Pending>(),
  nextId: 1,

  failPending(reason: string, sock?: net.Socket): void {
    for (const [id, p] of this.pending) {
      if (sock && p.sock !== sock) continue;
      clearTimeout(p.timer);
      this.pending.delete(id);
      p.reject(new Error(reason));
    }
  },

  onLine(line: string, sock: net.Socket): void {
    let msg: { type?: string; error?: string; id?: number; ok?: boolean; result?: unknown };
    try { msg = JSON.parse(line); } catch { return; }
    if (!msg || typeof msg !== "object" || Array.isArray(msg)) return;
    if (msg.type === "error") { this.failPending(String(msg.error || NOT_CONNECTED), sock); return; }
    const p = this.pending.get(msg.id as number);
    if (!p || p.sock !== sock) return;
    this.pending.delete(msg.id as number);
    clearTimeout(p.timer);
    if (msg.ok) p.resolve(msg.result);
    else p.reject(new Error(msg.error || "Firefox reported an error without details."));
  },

  connect(): Promise<net.Socket> {
    if (this.sock) return Promise.resolve(this.sock);
    if (!this.connecting) this.connecting = this.open().finally(() => { this.connecting = null; });
    return this.connecting;
  },

  open(): Promise<net.Socket> {
    return new Promise((resolve, reject) => {
      let target: string;
      const token = readToken();
      try { target = endpoint(); } catch { return reject(new Error(NOT_CONNECTED)); }
      if (!token) return reject(new Error(NOT_CONNECTED));
      const s = net.connect(target);
      let buf = "";
      s.setEncoding("utf8");
      s.on("error", () => reject(new Error(NOT_CONNECTED)));
      s.once("connect", () => {
        this.sock = s;
        s.write(`${JSON.stringify({ type: "hello", token })}\n`);
        resolve(s);
      });
      s.on("data", (d) => {
        buf += d;
        if (buf.length > MAX_LINE) { s.destroy(); return; }
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          if (line) this.onLine(line, s);
        }
      });
      s.on("close", () => {
        if (this.sock === s) this.sock = null;
        this.failPending("Firefox disconnected before answering.", s);
      });
    });
  },

  async forward(cmd: string, args: Record<string, unknown>): Promise<unknown> {
    const s = await this.connect();
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const limit = CALL_TIMEOUT_MS + askWaitMs(cmd);
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Firefox didn't answer "${cmd}" within ${limit / 1000} seconds. The page may be busy or showing a pop-up window. Check the Firefox window, then try again.`));
      }, limit);
      this.pending.set(id, { sock: s, resolve, reject, timer });
      s.write(`${JSON.stringify({ id, cmd, args })}\n`);
    });
  },
};
