export type ToolContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
export interface ToolResult {
  content: ToolContent[];
  isError?: boolean;
}

export const textResult = (t: unknown): ToolResult => ({ content: [{ type: "text", text: typeof t === "string" ? t : JSON.stringify(t, null, 2) }] });
export const errorResult = (msg: string): ToolResult => ({ content: [{ type: "text", text: `Error: ${msg}` }], isError: true });
