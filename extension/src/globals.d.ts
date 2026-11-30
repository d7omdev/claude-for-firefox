interface ClaudeOverlay {
  wake(): void;
  glide(x: number, y: number): Promise<void> | void;
  ripple(x: number, y: number): void;
  hideForScreenshot(): Promise<void> | void;
}

interface Window {
  /** Set by content.ts so injecting it twice does nothing. */
  __claudeBridgeLoaded?: boolean;
  /** Set by overlay.ts, which is injected before content.ts. */
  __claudeOverlay?: ClaudeOverlay;
}
