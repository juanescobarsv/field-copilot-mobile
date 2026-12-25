/** Waits between tries, about 1.9 s in total. The page being left needs a moment to free its files. */
export const OPEN_RETRY_DELAYS_MS = [50, 100, 250, 500, 1000];

export const STORAGE_BUSY_MESSAGE =
  "Field Copilot is open in another tab, and only one tab can use the offline database. Close the other tab, then select Retry.";

/** Another tab, or a page that is still closing, holds the database files. */
export class StorageBusyError extends Error {
  constructor(cause: unknown) {
    super(STORAGE_BUSY_MESSAGE, { cause });
    this.name = "StorageBusyError";
  }
}

// The SQLite worker passes on only the message, not the error name. This is Chromium's text.
const isLocked = (error: unknown): boolean =>
  error instanceof Error && /another open Access Handle/i.test(error.message);

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Retries every failure, because other browsers word the lock error differently. */
export async function openWithRetry<T>(
  open: () => Promise<T>,
  sleep: (ms: number) => Promise<void> = wait,
): Promise<T> {
  for (const delay of OPEN_RETRY_DELAYS_MS) {
    try {
      return await open();
    } catch {
      await sleep(delay);
    }
  }
  try {
    return await open();
  } catch (error) {
    throw isLocked(error) ? new StorageBusyError(error) : error;
  }
}
