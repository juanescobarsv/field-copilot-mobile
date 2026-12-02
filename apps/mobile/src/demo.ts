import type { SyncStore, SyncTransport } from "@field/shared";

export const DEMO_BANNER_TEXT = "Public demo: read-only, recorded data";
export const DEMO_PUSH_REFUSED = "Public demo is read-only: edits stay on this device.";

type FetchLike = (url: string) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

export const HEALTH_TIMEOUT_MS = 2_000;

export async function fetchPublicDemo(
  baseUrl: string,
  fetchImpl: FetchLike = fetch,
  timeoutMs = HEALTH_TIMEOUT_MS,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  try {
    const res = await Promise.race([fetchImpl(`${baseUrl}/health`), timeout]);
    if (!res?.ok) return false;
    const body = (await res.json()) as { publicDemo?: unknown } | null;
    return body?.publicDemo === true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Pulls as usual; a push is refused locally without any request. */
export function demoTransport(remote: SyncTransport): SyncTransport {
  return {
    push: () => Promise.reject(new Error(DEMO_PUSH_REFUSED)),
    pull: (cursor) => remote.pull(cursor),
  };
}

/** Hides the outbox from the engine so pulls keep running; queued edits stay pending on the device. */
export function demoStore(store: SyncStore): SyncStore {
  return { ...store, readOutbox: () => [] };
}
