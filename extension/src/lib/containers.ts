/* Firefox containers (contextual identities): picking one by name and naming a tab's container. */

export interface ContainerInfo { cookieStoreId: string; name: string; color?: string; icon?: string }

export const DEFAULT_STORE = "firefox-default";
const NO_CONTAINER: ContainerInfo = { cookieStoreId: DEFAULT_STORE, name: "No container" };
const NO_CONTAINER_WORDS: ReadonlySet<string> = new Set(["default", "none", "no container"]);

// Finds a container by its cookieStoreId or its name (case-insensitive). "default", "none" and "no container" mean no container.
export function pickContainer(list: readonly ContainerInfo[], wanted: string): ContainerInfo {
  const w = wanted.trim();
  const lw = w.toLowerCase();
  if (NO_CONTAINER_WORDS.has(lw) || w === DEFAULT_STORE) return NO_CONTAINER;
  const hit = list.find((c) => c.cookieStoreId === w) ?? list.find((c) => c.name.trim().toLowerCase() === lw);
  if (hit) return hit;
  if (!list.length) throw new Error("This browser has no containers, or containers are switched off.");
  throw new Error(`No container named "${w}". Containers: ${list.map((c) => c.name).join(", ")}. Use containers_list to see them.`);
}

// The container's name for a tab, or undefined for tabs outside any container (default and private).
export function containerName(list: readonly ContainerInfo[], cookieStoreId: string | undefined): string | undefined {
  if (!cookieStoreId || !cookieStoreId.startsWith("firefox-container-")) return undefined;
  return list.find((c) => c.cookieStoreId === cookieStoreId)?.name ?? cookieStoreId;
}
