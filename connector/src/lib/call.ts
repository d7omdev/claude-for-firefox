import { TOOLS, TOOL_MAP, checkArgs } from "./tools";
import { normalizeWebUrl, sleep } from "./util";
import { ONLY_WEB } from "./messages";
import { textResult, errorResult, type ToolResult } from "./results";
import { connectionStatus } from "./status";
import { openLocal } from "./local-open";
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

export async function callTool(link: Forwarder, name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
  const tool = TOOL_MAP.get(name);
  if (!tool) return errorResult(`Unknown tool "${name}". Available tools: ${TOOLS.map((t) => t.name).join(", ")}.`);
  const problem = checkArgs(tool, args);
  if (problem) return errorResult(`Invalid arguments for ${name}: ${problem}.`);
  try {
    if (name === "wait") {
      const seconds = args.seconds as number;
      await sleep(seconds * 1000);
      return textResult(`Waited ${seconds} s.`);
    }
    if (name === "connection_status") return textResult(await connectionStatus(link));
    if (name === "open_local") return textResult(await openLocal(link, args));
    if (name === "tab_open" || (name === "navigate" && !isHistoryStep(args.url))) {
      const url = normalizeWebUrl(args.url);
      if (!url) return errorResult(ONLY_WEB);
      args = { ...args, url };
    }
    const result = await link.forward(name, args);
    return name === "screenshot" ? screenshotResult(result as ScreenshotData) : textResult(result);
  } catch (e) {
    return errorResult((e as Error).message || String(e));
  }
}
