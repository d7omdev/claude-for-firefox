import { TOOL_MAP, checkArgs } from "./tools";
import { errorResult, type ToolContent, type ToolResult } from "./results";
import type { StepOutcome } from "./call";
import type { Forwarder } from "./link";

export interface Action { tool: string; args?: Record<string, unknown> }
type RunStep = (link: Forwarder, name: string, args: Record<string, unknown>, expectHost?: string) => Promise<StepOutcome>;
interface Pin { tabId?: number; host?: string }

const MAX_IMAGES = 4;
const MAX_WAIT_S = 60;
const DEADLINE_MS = 120_000;
const FORBIDDEN = new Set(["batch", "connection_status"]);
const IMAGE_TOOLS = new Set(["screenshot", "zoom"]);
const INPUT_TOOLS = new Set(["click", "type", "key", "form_input", "scroll", "hover", "drag", "file_upload"]);
const MOVES_TAB = new Set(["tab_open", "tab_select", "navigate"]);

function hostOf(url: unknown): string | undefined {
  try { return typeof url === "string" ? new URL(url).hostname : undefined; } catch { return undefined; }
}

function validate(actions: Action[]): string {
  let images = 0;
  let waited = 0;
  for (const [i, { tool: name, args = {} }] of actions.entries()) {
    const at = `step ${i + 1} (${name})`;
    const tool = TOOL_MAP.get(name);
    if (!tool) return `${at}: unknown tool`;
    if (FORBIDDEN.has(name)) return `${at}: ${name} can't be used inside a batch`;
    const problem = checkArgs(tool, args);
    if (problem) return `${at}: ${problem}`;
    if (IMAGE_TOOLS.has(name) && ++images > MAX_IMAGES) return `${at}: at most ${MAX_IMAGES} screenshot or zoom steps per batch`;
    if (name === "wait" && (waited += args.seconds as number) > MAX_WAIT_S) return `${at}: wait totals more than ${MAX_WAIT_S} s`;
  }
  return "";
}

// The step's text comes first so its image is preceded by its label.
function stepBlocks(label: string, result: ToolResult): ToolContent[] {
  const texts = result.content.flatMap((c) => (c.type === "text" ? [c.text] : []));
  const images = result.content.filter((c) => c.type === "image");
  return [{ type: "text", text: `${label} ${texts.join(" ")}`.trimEnd() }, ...images];
}

async function tabHost(link: Forwarder, tabId?: number): Promise<Pin> {
  const r = (await link.forward("tab_host", tabId === undefined ? {} : { tabId })) as { tabId?: number; host?: string | null };
  return { tabId: r.tabId, host: r.host ?? undefined };
}

export async function runBatch(link: Forwarder, actions: Action[], run: RunStep, now: () => number = Date.now): Promise<ToolResult> {
  const invalid = validate(actions);
  if (invalid) return errorResult(`Invalid batch, nothing was run. ${invalid}.`);
  let pin: Pin;
  try {
    pin = await tabHost(link, actions[0]!.args?.tabId as number | undefined);
  } catch (e) {
    return errorResult(`Nothing was run. ${(e as Error).message}`);
  }
  const started = now();
  const total = actions.length;
  const content: ToolContent[] = [];
  const stop = (i: number): ToolResult => {
    const rest = total - i - 1;
    const skipped = rest ? `${rest} later step${rest > 1 ? "s were" : " was"} not run` : "no later steps to skip";
    content.push({ type: "text", text: `batch stopped at step ${i + 1} of ${total}; ${skipped}.` });
    return { content, isError: true };
  };
  for (const [i, { tool: name, args: given = {} }] of actions.entries()) {
    const label = `[${i + 1}/${total} ${name}]`;
    if (now() - started > DEADLINE_MS) {
      content.push({ type: "text", text: `${label} Error: batch stopped: ${DEADLINE_MS / 1000} s limit` });
      return stop(i);
    }
    let args = given;
    if ("tabId" in TOOL_MAP.get(name)!.inputSchema.properties && name !== "tab_select" && name !== "tab_close") {
      try {
        if (args.tabId === undefined) args = pin.tabId === undefined ? args : { ...args, tabId: pin.tabId };
        else if (args.tabId !== pin.tabId) pin = await tabHost(link, args.tabId as number);
      } catch (e) {
        content.push({ type: "text", text: `${label} Error: ${(e as Error).message}` });
        return stop(i);
      }
    }
    const { result, raw } = await run(link, name, args, INPUT_TOOLS.has(name) ? pin.host : undefined);
    content.push(...stepBlocks(label, result));
    if (result.isError) return stop(i);
    if (MOVES_TAB.has(name)) {
      const r = (raw ?? {}) as { tabId?: unknown; url?: unknown };
      pin = { tabId: typeof r.tabId === "number" ? r.tabId : pin.tabId, host: hostOf(r.url) };
    }
  }
  content.push({ type: "text", text: `batch done: ${total} step${total > 1 ? "s" : ""}` });
  return { content };
}
