import {
  createHttpTransport,
  createSyncEngine,
  type SyncEngine,
  type SyncEvent,
  type SyncStore,
  type SyncTimers,
  type SyncTransport,
} from "@field/shared";

export type NetInfoLike = {
  addEventListener(
    listener: (state: {
      isConnected: boolean | null;
      isInternetReachable?: boolean | null;
    }) => void,
  ): () => void;
};

export type AppStateLike = {
  addEventListener(type: "change", listener: (state: string) => void): { remove(): void };
};

export type StartSyncDeps = {
  store: SyncStore;
  baseUrl: string;
  netInfo: NetInfoLike;
  appState: AppStateLike;
  timers: SyncTimers;
  transport?: SyncTransport;
  onEvent?: (e: SyncEvent) => void;
};

export function startSync(deps: StartSyncDeps): { engine: SyncEngine; stop(): void } {
  const engine = createSyncEngine({
    store: deps.store,
    transport: deps.transport ?? createHttpTransport(deps.baseUrl),
    timers: deps.timers,
    ...(deps.onEvent ? { onEvent: deps.onEvent } : {}),
  });
  const unsubscribeNet = deps.netInfo.addEventListener((s) => {
    engine.setNetOnline(s.isConnected === true && s.isInternetReachable !== false);
  });
  const appSub = deps.appState.addEventListener("change", (state) => {
    if (state === "active") void engine.requestSync();
  });
  void engine.requestSync();
  return {
    engine,
    stop() {
      unsubscribeNet();
      appSub.remove();
      engine.stop();
    },
  };
}
