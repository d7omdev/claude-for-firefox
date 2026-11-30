interface Point { x: number; y: number }

interface DragHooks {
  begin(): void | Promise<void>;
  step(i: number, x: number, y: number): void | Promise<void>;
}

interface ClaudeOverlay {
  wake(): void;
  glide(x: number, y: number): Promise<void> | void;
  ripple(x: number, y: number): void;
  drag(from: Point, to: Point, steps: number, hooks: DragHooks): Promise<void>;
  flashRegion(r: { x: number; y: number; width: number; height: number }): void;
  hideForScreenshot(): Promise<void> | void;
}

interface Window {
  /** Set by content.ts so injecting it twice does nothing. */
  __claudeBridgeLoaded?: boolean;
  /** Set by overlay.ts, which is injected before content.ts. */
  __claudeOverlay?: ClaudeOverlay;
}
