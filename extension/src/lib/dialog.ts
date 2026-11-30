export type DialogKind = "alert" | "confirm" | "prompt";
export type DialogMode = "accept" | "dismiss" | "off";

export interface DialogState { until: number; mode: DialogMode }

export interface DialogAnswer { value: boolean | string | null | undefined; label: string }

export const ACTIVE_WINDOW_MS = 120_000;
export const QUEUE_MAX = 20;
export const MESSAGE_MAX = 500;

export const isDialogMode = (v: unknown): v is DialogMode => v === "accept" || v === "dismiss" || v === "off";

// null means the real dialog shows: Claude has not touched this tab recently, or the user chose to see them.
export function decide(state: DialogState, now: number, kind: DialogKind, defaultText = ""): DialogAnswer | null {
  if (state.mode === "off" || now >= state.until) return null;
  const ok = state.mode === "accept";
  switch (kind) {
    case "alert": return { value: undefined, label: "dismissed" };
    case "confirm": return { value: ok, label: ok ? "OK" : "Cancel" };
    case "prompt": return ok ? { value: defaultText, label: JSON.stringify(defaultText) } : { value: null, label: "Cancel" };
  }
}

export interface DialogReport { kind: DialogKind; message: string; label: string }

export const dialogLine = (r: DialogReport): string => `Dialog: ${r.kind}(${JSON.stringify(r.message)}) → ${r.label}`;
