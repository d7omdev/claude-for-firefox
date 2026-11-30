export type Answer = "allow" | "deny" | "timeout" | "cancel";

export const ASK_TTL_MS = 60_000;
export const DENY_COOLDOWN_MS = 15_000;

export const ACTING_ON_TAB: ReadonlySet<string> = new Set(["click", "type", "key", "form_input", "scroll", "hover", "drag", "file_upload", "navigate", "tab_close"]);

const label = (title: string | undefined): string => (title || "").replace(/\s+/g, " ").trim().slice(0, 80) || "untitled";

export function refusalFor(answer: "deny" | "timeout", title: string | undefined): string {
  const tab = label(title);
  return answer === "deny"
    ? `The user didn't allow Claude to use this tab (${tab}). Ask them, or open a new tab with tab_open.`
    : `The user didn't answer in time to let Claude use this tab (${tab}). Ask them, or open a new tab with tab_open.`;
}

export interface PromptDeps {
  now: () => number;
  schedule: (fn: () => void, ms: number) => () => void;
  onChange?: () => void;
}

interface Waiting { promise: Promise<Answer>; finish: (a: Answer) => void }

// One pending question per tab: concurrent requests share it. "Don't allow" is remembered briefly so a retrying
// model doesn't raise the same question over and over.
export function createPrompter({ now, schedule, onChange = () => {} }: PromptDeps) {
  const waiting = new Map<number, Waiting>();
  const deniedUntil = new Map<number, number>();

  function request(tabId: number): Promise<Answer> {
    const existing = waiting.get(tabId);
    if (existing) return existing.promise;
    if ((deniedUntil.get(tabId) ?? 0) > now()) return Promise.resolve("deny");
    let finish!: (a: Answer) => void;
    const promise = new Promise<Answer>((resolve) => {
      const cancelTimer = schedule(() => finish("timeout"), ASK_TTL_MS);
      finish = (a) => {
        if (waiting.get(tabId)?.finish !== finish) return;
        cancelTimer();
        waiting.delete(tabId);
        if (a === "deny") deniedUntil.set(tabId, now() + DENY_COOLDOWN_MS);
        else deniedUntil.delete(tabId);
        resolve(a);
        onChange();
      };
    });
    waiting.set(tabId, { promise, finish });
    onChange();
    return promise;
  }

  return {
    request,
    answer(tabId: number, allow: boolean): boolean {
      const w = waiting.get(tabId);
      if (!w) return false;
      w.finish(allow ? "allow" : "deny");
      return true;
    },
    settleAll(a: Answer): void { for (const w of [...waiting.values()]) w.finish(a); },
    forget(tabId: number): void { waiting.get(tabId)?.finish("cancel"); deniedUntil.delete(tabId); },
    pending: (): number[] => [...waiting.keys()],
    has: (tabId: number): boolean => waiting.has(tabId),
  };
}

export type Prompter = ReturnType<typeof createPrompter>;
