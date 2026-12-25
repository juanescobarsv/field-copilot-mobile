import { applyMutation, type MergeRecord } from "./merge.js";
import { materialize, seedRegisters } from "./seed.js";
import { PullResponse, PushResponse, type PulledRecord } from "./sync-protocol.js";
import type { Conflict, Mutation } from "./mutation.js";
import type { WorkOrder } from "./work-order.js";

export const BATCH_SIZE = 50;
export const PULL_OVERLAP = 100;
export const BACKOFF_BASE_MS = 1_000;
export const BACKOFF_CAP_MS = 60_000;

export function backoffDelay(attempt: number): number {
  return Math.min(BACKOFF_BASE_MS * 2 ** (attempt - 1), BACKOFF_CAP_MS);
}

export function mergePulled(pulled: PulledRecord, pending: Mutation[]): WorkOrder {
  const mine = pending.filter((m) => m.workOrderId === pulled.workOrder.id);
  if (mine.length === 0) return pulled.workOrder;
  let record: MergeRecord = {
    id: pulled.workOrder.id,
    registers: seedRegisters(pulled.workOrder, pulled.registers),
  };
  for (const m of mine) record = applyMutation(record, m).record;
  return materialize(pulled.workOrder, record);
}

export interface SyncStore {
  /** The id this device writes under; undefined when the server has no conflicts to report. */
  nodeId(): string | undefined;
  readOutbox(limit: number): Mutation[];
  ack(mutationIds: string[]): void;
  getCursor(): number;
  setCursor(cursor: number): void;
  applyPulled(records: PulledRecord[]): void;
  addConflicts(conflicts: Conflict[], pushed: Mutation[]): void;
  /** Takes an edit the server will never accept out of the outbox, and keeps a record of it. */
  setAside(mutation: Mutation, reason: string): void;
  /** Gives queued edits stamped by a wrong device clock a time the server accepts. */
  restampSkewed(serverNow: number): number;
}

/** The server refused the content of a request, so sending it again cannot work. */
export class PushRejectedError extends Error {}

/** The device clock was too far ahead when these edits were made. */
export class ClockSkewError extends Error {
  constructor(
    message: string,
    readonly serverNow: number,
  ) {
    super(message);
  }
}

export interface SyncTransport {
  push(mutations: Mutation[]): Promise<PushResponse>;
  pull(cursor: number, node?: string): Promise<PullResponse>;
}

export type SyncTimers<H = unknown> = {
  setTimeout(fn: () => void, ms: number): H;
  clearTimeout(handle: H): void;
};

export type SyncEvent =
  | { type: "offline" }
  | { type: "push"; sent: number; acked: number; conflicts: number }
  | { type: "restamped"; edits: number }
  | { type: "rejected"; workOrderId: string; field: string; error: string }
  | { type: "pull"; records: number; cursor: number }
  | { type: "retry"; attempt: number; delayMs: number; error: string }
  | { type: "idle" };

export type SyncEngine = {
  requestSync(): Promise<void>;
  setNetOnline(online: boolean): void;
  setManualOffline(offline: boolean): void;
  isOnline(): boolean;
  stop(): void;
};

export type SyncEngineDeps = {
  store: SyncStore;
  transport: SyncTransport;
  timers: SyncTimers;
  onEvent?: (e: SyncEvent) => void;
};

export function createSyncEngine({
  store,
  transport,
  timers,
  onEvent,
}: SyncEngineDeps): SyncEngine {
  let netOnline = true;
  let manualOffline = false;
  let attempts = 0;
  let running: Promise<void> | undefined;
  let rerun = false;
  let timer: unknown;
  let stopped = false;
  const emit = (e: SyncEvent) => onEvent?.(e);
  const online = () => netOnline && !manualOffline;

  async function push(batch: Mutation[]): Promise<void> {
    let res: PushResponse;
    try {
      res = PushResponse.parse(await transport.push(batch));
    } catch (err) {
      const [first] = batch;
      if (!(err instanceof PushRejectedError) || !first) throw err;
      if (batch.length === 1) {
        store.setAside(first, err.message);
        const { workOrderId, field } = first;
        emit({ type: "rejected", workOrderId, field, error: err.message });
        return;
      }
      // The server takes a batch whole or not at all: halve it until the refused edit is alone.
      const middle = Math.ceil(batch.length / 2);
      await push(batch.slice(0, middle));
      await push(batch.slice(middle));
      return;
    }
    const sent = new Set(batch.map((m) => m.mutationId));
    const acked = res.acks.map((a) => a.mutationId).filter((id) => sent.has(id));
    if (acked.length === 0) throw new Error("push acknowledged no mutations");
    store.ack(acked);
    store.addConflicts(res.conflicts, batch);
    emit({
      type: "push",
      sent: batch.length,
      acked: acked.length,
      conflicts: res.conflicts.length,
    });
  }

  async function drain(): Promise<void> {
    for (;;) {
      const batch = store.readOutbox(BATCH_SIZE);
      if (batch.length === 0) return;
      await push(batch);
    }
  }

  async function pull(): Promise<void> {
    let cursor = store.getCursor();
    for (;;) {
      const from = Math.max(0, cursor - PULL_OVERLAP);
      const res = PullResponse.parse(await transport.pull(from, store.nodeId()));
      store.applyPulled(res.records);
      if (res.conflicts?.length) store.addConflicts(res.conflicts, []);
      emit({ type: "pull", records: res.records.length, cursor: res.cursor });
      if (res.head !== undefined && res.head < cursor) {
        // Another database, whose sequence started over: nothing here is known, so read it all.
        cursor = 0;
        store.setCursor(cursor);
        continue;
      }
      if (res.cursor <= cursor) return;
      cursor = res.cursor;
      store.setCursor(cursor);
    }
  }

  async function drainPastSkew(): Promise<void> {
    try {
      await drain();
    } catch (err) {
      if (!(err instanceof ClockSkewError)) throw err;
      // The newest accepted write of this device sets the floor for the new times.
      await pull();
      const edits = store.restampSkewed(err.serverNow);
      if (edits === 0) throw err;
      emit({ type: "restamped", edits });
      await drain();
    }
  }

  async function cycle(): Promise<void> {
    if (!online()) {
      emit({ type: "offline" });
      return;
    }
    try {
      let pushError: unknown;
      try {
        await drainPastSkew();
      } catch (err) {
        pushError = err;
      }
      // A push that cannot go through must not hide what the other devices did.
      await pull();
      if (pushError !== undefined) throw pushError;
      attempts = 0;
      emit({ type: "idle" });
    } catch (err) {
      attempts += 1;
      const delayMs = backoffDelay(attempts);
      emit({
        type: "retry",
        attempt: attempts,
        delayMs,
        error: err instanceof Error ? err.message : String(err),
      });
      timer = timers.setTimeout(() => void requestSync(), delayMs);
    }
  }

  function requestSync(): Promise<void> {
    if (stopped) return Promise.resolve();
    if (timer !== undefined) {
      timers.clearTimeout(timer);
      timer = undefined;
    }
    if (running) {
      rerun = true;
      return running;
    }
    running = (async () => {
      try {
        do {
          rerun = false;
          await cycle();
        } while (rerun && !stopped);
      } finally {
        running = undefined;
      }
    })();
    return running;
  }

  return {
    requestSync,
    setNetOnline(v) {
      const wasOnline = online();
      netOnline = v;
      if (wasOnline && !online()) emit({ type: "offline" });
      if (!wasOnline && online()) void requestSync();
    },
    setManualOffline(v) {
      const wasOnline = online();
      manualOffline = v;
      if (!wasOnline && online()) void requestSync();
    },
    isOnline: online,
    stop() {
      stopped = true;
      if (timer !== undefined) timers.clearTimeout(timer);
      timer = undefined;
    },
  };
}

export const REQUEST_TIMEOUT_MS = 15_000;

export function createHttpTransport(
  baseUrl: string,
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response> = fetch,
  { timers = globalThis as SyncTimers, timeoutMs = REQUEST_TIMEOUT_MS } = {},
): SyncTransport {
  async function json(url: string, init?: RequestInit): Promise<unknown> {
    const controller = new AbortController();
    const handle = timers.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, { ...init, signal: controller.signal });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
        const error = body?.error;
        const code =
          typeof error === "object" && error !== null && "code" in error ? error.code : error;
        const message = `sync request failed: ${res.status}${typeof code === "string" ? ` ${code}` : ""}`;
        const serverNow =
          typeof error === "object" && error !== null && "serverTime" in error
            ? error.serverTime
            : undefined;
        if (code === "clock_skew" && Number.isSafeInteger(serverNow)) {
          throw new ClockSkewError(message, Number(serverNow));
        }
        // Only the API's own verdict on the content counts: a proxy can answer 400 for other reasons.
        const refused = res.status === 413 || (res.status === 400 && code === "validation_error");
        throw refused ? new PushRejectedError(message) : new Error(message);
      }
      return await res.json();
    } catch (err) {
      if (controller.signal.aborted)
        throw new Error(`sync request timed out after ${timeoutMs}ms`, { cause: err });
      throw err;
    } finally {
      timers.clearTimeout(handle);
    }
  }
  return {
    async push(mutations) {
      return PushResponse.parse(
        await json(`${baseUrl}/api/sync`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ mutations }),
        }),
      );
    },
    async pull(cursor, node) {
      const asking = node === undefined ? "" : `&node=${encodeURIComponent(node)}`;
      return PullResponse.parse(await json(`${baseUrl}/api/sync?cursor=${cursor}${asking}`));
    },
  };
}
