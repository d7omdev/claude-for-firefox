import { expect, test } from "bun:test";
import { DEFAULT_STORE, containerName, pickContainer, type ContainerInfo } from "../src/lib/containers";

const LIST: ContainerInfo[] = [
  { cookieStoreId: "firefox-container-1", name: "Personal", color: "blue", icon: "fingerprint" },
  { cookieStoreId: "firefox-container-2", name: "Work", color: "orange", icon: "briefcase" },
];

test("a container is found by name, ignoring case and spaces, or by cookieStoreId", () => {
  expect(pickContainer(LIST, "personal").cookieStoreId).toBe("firefox-container-1");
  expect(pickContainer(LIST, "  WORK ").cookieStoreId).toBe("firefox-container-2");
  expect(pickContainer(LIST, "firefox-container-2").name).toBe("Work");
});

test("default, none and no container mean the default store", () => {
  for (const w of ["default", "None", "no container", DEFAULT_STORE]) expect(pickContainer(LIST, w).cookieStoreId).toBe(DEFAULT_STORE);
});

test("an unknown name lists the containers there are", () => {
  expect(() => pickContainer(LIST, "Banking")).toThrow(/No container named "Banking"\. Containers: Personal, Work\./);
  expect(() => pickContainer([], "Personal")).toThrow(/no containers/);
});

test("only container tabs get a container name", () => {
  expect(containerName(LIST, "firefox-container-1")).toBe("Personal");
  expect(containerName(LIST, "firefox-container-9")).toBe("firefox-container-9");
  for (const id of [undefined, DEFAULT_STORE, "firefox-private"]) expect(containerName(LIST, id)).toBeUndefined();
});
