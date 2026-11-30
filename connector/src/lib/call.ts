import { TOOLS, TOOL_MAP, checkArgs } from "./tools";
import { normalizeWebUrl, sleep } from "./util";
import { ONLY_WEB } from "./messages";
import { textResult, errorResult, zoomResult, type ToolResult, type ZoomData } from "./results";
import { connectionStatus } from "./status";
import { openLocal } from "./local-open";
import { uploadArgs } from "./upload";
import { runBatch, type Action } from "./batch";
import type { Forwarder } from "./link";

const isHistoryStep = (url: unknown): boolean => /^(back|forward)$/i.test(String(url).trim());

interface ScreenshotData { data: string; width: number; height: number; tabId: number }

function screenshotResult(result: ScreenshotData): ToolResult {
  return {
    content: [
      { type: "image", data: result.data, mimeType: "image/png" },
      { type: "text", text: `viewport ${result.width}x${result.height} CSS px (tabId ${result.tabId})` },
    ],
  };
}

export interface StepOutcome { result: ToolResult; raw?: unknown }

export const callTool = async (link: Forwarder, name: string, args: Record<string, unknown> = {}): Promise<ToolResult> => (await callStep(link, name, args)).result;

// expectHost is set only by batch, after validation: input tools refuse to act on any other host.
export async function callStep(link: Forwarder, name: string, args: Record<string, unknown> = {}, expectHost?: string): Promise<StepOutcome> {
  const tool = TOOL_MAP.get(name);
  if (!tool) return { result: errorResult(`Unknown tool "${name}". Available tools: ${TOOLS.map((t) => t.name).join(", ")}.`) };
  const problem = checkArgs(tool, args);
  if (problem) return { result: errorResult(`Invalid arguments for ${name}: ${problem}.`) };
  try {
    if (name === "batch") return { result: await runBatch(link, args.actions as Action[], callStep) };
    return await dispatch(link, name, args, expectHost);
  } catch (e) {
    return { result: errorResult((e as Error).message || String(e)) };
  }
}

async function dispatch(link: Forwarder, name: string, args: Record<string, unknown>, expectHost?: string): Promise<StepOutcome> {
  if (name === "wait") {
    const seconds = args.seconds as number;
    await sleep(seconds * 1000);
    return { result: textResult(`Waited ${seconds} s.`) };
  }
  if (name === "connection_status") return { result: textResult(await connectionStatus(link)) };
  if (name === "open_local") return { result: textResult(await openLocal(link, args)) };
  if (name === "tab_open" || (name === "navigate" && !isHistoryStep(args.url))) {
    const url = normalizeWebUrl(args.url);
    if (!url) return { result: errorResult(ONLY_WEB) };
    args = { ...args, url };
  }
  if (name === "file_upload") args = await uploadArgs(link, args);
  if (expectHost) args = { ...args, _expectHost: expectHost };
  const raw = await link.forward(name, args);
  if (name === "screenshot") return { result: withDialogs(screenshotResult(raw as ScreenshotData), raw), raw };
  if (name === "zoom") return { result: withDialogs(zoomResult(raw as ZoomData), raw), raw };
  return { result: withDialogs(textResult(stripDialogs(raw)), raw), raw };
}

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const dialogsOf = (raw: unknown): string[] => (isRecord(raw) && Array.isArray(raw.dialogs) ? raw.dialogs.filter((d): d is string => typeof d === "string") : []);

function stripDialogs(raw: unknown): unknown {
  if (!dialogsOf(raw).length) return raw;
  const { dialogs: _dialogs, ...rest } = raw as Record<string, unknown>;
  return rest;
}

// Pop-up dialogs the add-on answered since the last command, as their own text block.
function withDialogs(result: ToolResult, raw: unknown): ToolResult {
  const lines = dialogsOf(raw);
  return lines.length ? { ...result, content: [...result.content, { type: "text", text: lines.join("\n") }] } : result;
}
