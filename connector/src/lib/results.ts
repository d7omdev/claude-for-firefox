export type ToolContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
export interface ToolResult {
  content: ToolContent[];
  isError?: boolean;
}

export const textResult = (t: unknown): ToolResult => ({ content: [{ type: "text", text: typeof t === "string" ? t : JSON.stringify(t, null, 2) }] });
export const errorResult = (msg: string): ToolResult => ({ content: [{ type: "text", text: `Error: ${msg}` }], isError: true });

export interface ZoomData { data: string; region: { x: number; y: number; width: number; height: number }; outWidth: number; outHeight: number; tabId: number }

export function zoomResult(r: ZoomData): ToolResult {
  const { x, y, width, height } = r.region;
  return {
    content: [
      { type: "image", data: r.data, mimeType: "image/png" },
      { type: "text", text: `zoom of ${width}x${height} at ${x},${y} → ${r.outWidth}x${r.outHeight} PNG (tabId ${r.tabId})` },
    ],
  };
}
