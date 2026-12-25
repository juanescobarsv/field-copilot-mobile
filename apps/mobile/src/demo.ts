import type { SyncStore, SyncTransport } from "@field/shared";

export const DEMO_BANNER_TEXT = "Public demo: read-only, recorded data";
export const DEMO_PUSH_REFUSED = "Public demo is read-only: edits stay on this device.";

type FetchLike = (url: string) => Promise<{ json(): Promise<unknown> }>;

export const HEALTH_TIMEOUT_MS = 2_000;
export const HEALTH_RECHECK_TIMEOUT_MS = 15_000;

/** Returns null when /health gave no readable answer in time, so the mode is still unknown. */
export async function fetchPublicDemo(
  baseUrl: string,
  fetchImpl: FetchLike = fetch,
  timeoutMs = HEALTH_TIMEOUT_MS,
): Promise<boolean | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  try {
    const res = await Promise.race([fetchImpl(`${baseUrl}/health`), timeout]);
    if (!res) return null;
    const body = (await res.json()) as { publicDemo?: unknown } | null;
    return body?.publicDemo === true;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export type DemoSwitch = { isDemo(): boolean; enable(): void };

/** Pulls as usual. In demo mode a push is refused locally; a server refusal turns demo mode on. */
export function demoTransport(remote: SyncTransport, demo: DemoSwitch): SyncTransport {
  return {
    async push(mutations) {
      if (demo.isDemo()) throw new Error(DEMO_PUSH_REFUSED);
      try {
        return await remote.push(mutations);
      } catch (err) {
        if (!(err instanceof Error && err.message.endsWith("demo_read_only"))) throw err;
        demo.enable();
        throw new Error(DEMO_PUSH_REFUSED, { cause: err });
      }
    },
    pull: (cursor, node) => remote.pull(cursor, node),
  };
}

/**
 * Hides the outbox from the engine in demo mode so pulls keep running; edits stay on the device.
 * Nothing is pushed, so no conflict can name this device, and pulls without an id share a cache.
 */
export function demoStore(store: SyncStore, demo: Pick<DemoSwitch, "isDemo">): SyncStore {
  return {
    ...store,
    readOutbox: (limit) => (demo.isDemo() ? [] : store.readOutbox(limit)),
    nodeId: () => (demo.isDemo() ? undefined : store.nodeId()),
  };
}
