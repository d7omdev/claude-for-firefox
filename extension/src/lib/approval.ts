import { originOf } from "./origin";

interface Entry { origin: string | undefined; following: boolean }

// Tabs Claude may act in, by tab id. An approval is bound to one origin. While `following` (Claude's own load is
// in flight, or a popup is still opening) the origin follows redirects; once the load settles, any origin change
// the page makes itself drops the approval.
export function createApprovals() {
  const tabs = new Map<number, Entry>();

  return {
    grant(tabId: number, url: string | undefined, follow = false): void {
      const origin = originOf(url);
      if (origin === undefined && !follow) return;
      tabs.set(tabId, { origin, following: follow });
    },
    has: (tabId: number): boolean => tabs.has(tabId),
    following: (tabId: number): boolean => tabs.get(tabId)?.following === true,
    check(tabId: number, url: string | undefined): boolean {
      const e = tabs.get(tabId);
      if (!e) return false;
      if (e.following) return true;
      if (originOf(url) === e.origin) return true;
      tabs.delete(tabId);
      return false;
    },
    onUrl(tabId: number, url: string | undefined): void {
      const e = tabs.get(tabId);
      if (!e) return;
      const origin = originOf(url);
      if (e.following) { if (origin !== undefined) tabs.set(tabId, { origin, following: true }); return; }
      if (origin !== e.origin) tabs.delete(tabId);
    },
    settle(tabId: number, url: string | undefined): void {
      const e = tabs.get(tabId);
      if (!e?.following) return;
      const origin = originOf(url);
      if (origin === undefined) tabs.delete(tabId);
      else tabs.set(tabId, { origin, following: false });
    },
    follow(tabId: number): void {
      const e = tabs.get(tabId);
      if (e) tabs.set(tabId, { ...e, following: true });
    },
    revoke: (tabId: number): void => { tabs.delete(tabId); },
    clear: (): void => tabs.clear(),
    ids: (): number[] => [...tabs.keys()],
  };
}

export type Approvals = ReturnType<typeof createApprovals>;
