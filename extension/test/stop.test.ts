import { expect, test } from "bun:test";
import { STOPPED_MESSAGE, applyStopAction, barMode, isStopAction, stopRefusal } from "../src/lib/stop";

test("while stopped everything but read-only status is refused", () => {
  for (const cmd of ["click", "navigate", "screenshot", "read_page", "tab_open", "batch", "local_config"]) expect(stopRefusal(true, cmd)).toBe(STOPPED_MESSAGE);
  for (const cmd of ["tabs_list", "containers_list", "connection_status"]) expect(stopRefusal(true, cmd)).toBeNull();
  expect(stopRefusal(false, "click")).toBeNull();
});

test("stop and resume set and clear the state; anything else is not an action", () => {
  expect(applyStopAction(false, "stop")).toBe(true);
  expect(applyStopAction(true, "stop")).toBe(true);
  expect(applyStopAction(true, "resume")).toBe(false);
  expect(isStopAction("stop") && isStopAction("resume")).toBe(true);
  for (const v of ["", "STOP", undefined, 1, null]) expect(isStopAction(v)).toBe(false);
});

test("the bar shows Stopped always, Active inside the window, nothing once it lapses", () => {
  expect(barMode(true, 0, 100)).toBe("stopped");
  expect(barMode(false, 200, 100)).toBe("active");
  expect(barMode(false, 100, 100)).toBeNull();
  expect(barMode(false, 0, 100)).toBeNull();
});
