export const STOPPED_MESSAGE = "The user pressed Stop in Firefox. Ask them how to continue; they can press Resume on the page or in the toolbar popup.";

// Read-only; connection_status never reaches the add-on (the helper answers it).
const READ_ONLY: ReadonlySet<string> = new Set(["connection_status", "tabs_list", "containers_list"]);

export const stopRefusal = (stopped: boolean, cmd: string): string | null => (stopped && !READ_ONLY.has(cmd) ? STOPPED_MESSAGE : null);

export type StopAction = "stop" | "resume";
export const isStopAction = (v: unknown): v is StopAction => v === "stop" || v === "resume";
export const applyStopAction = (_stopped: boolean, action: StopAction): boolean => action === "stop";

export type BarMode = "active" | "stopped" | null;

// Stopped always shows; otherwise the bar lasts exactly as long as the tab's active window.
export const barMode = (stopped: boolean, until: number, now: number): BarMode => (stopped ? "stopped" : now < until ? "active" : null);
