export const INSTALL_COMMAND = "npx claude-for-firefox install";
export const INSTALL_PROMPT = `Install Claude for Firefox for me by running: ${INSTALL_COMMAND} — then tell me to restart you.`;

export type HostProblem = "" | "missing" | "lost" | "failed";

export const HELPER_HINTS: Record<Exclude<HostProblem, "">, string> = {
  missing: "The helper isn't installed yet. Run the install command below.",
  lost: "Firefox lost the helper. Run the install command again.",
  failed: "The helper stopped right away. Run the install command again.",
};

export interface BridgeStatus {
  enabled: boolean;
  connected: boolean;
  problem: HostProblem;
  lastError: string;
  stopped: boolean;
}

export interface AuditEntry {
  time: string;
  cmd: string;
  url: string;
  summary: string;
}

export const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
