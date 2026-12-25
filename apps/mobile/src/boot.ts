import NetInfo from "@react-native-community/netinfo";
import { AppState, Platform } from "react-native";
import { createHttpTransport, systemClock } from "@field/shared";
import { resolveApiBase, type ApiEnv } from "./extraction/config";
import { createAppModel, type AppModel } from "./app-model";
import { demoStore, demoTransport, fetchPublicDemo, HEALTH_RECHECK_TIMEOUT_MS } from "./demo";
import { startSync } from "./sync/start-sync";

function newId(): string {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  return Array.from({ length: 4 }, () =>
    Math.floor(Math.random() * 0x100000000)
      .toString(16)
      .padStart(8, "0"),
  ).join("-");
}

export const apiEnv = (): ApiEnv => ({
  apiUrl: process.env.EXPO_PUBLIC_API_URL,
  platform: Platform.OS,
  dev: __DEV__,
});

export async function bootApp(): Promise<{ model: AppModel; stop(): void }> {
  const baseUrl = resolveApiBase(apiEnv());
  // Asked while the database opens, so the answer does not add a round trip to the start.
  const health = fetchPublicDemo(baseUrl);
  const { openExpoDb } = await import("./db/expo-db");
  const db = await openExpoDb("field.db");
  const demo = {
    isDemo: () => model.view.getState().demo,
    enable: () => model.view.setState({ demo: true }),
  };
  const transport = demoTransport(createHttpTransport(baseUrl), demo);
  const model = createAppModel({
    db,
    clock: systemClock,
    newId,
    remotePush: (mutations) => transport.push(mutations),
  });
  const publicDemo = await health;
  if (publicDemo) demo.enable();
  if (publicDemo === null) {
    void fetchPublicDemo(baseUrl, fetch, HEALTH_RECHECK_TIMEOUT_MS).then((late) => {
      if (late) demo.enable();
    });
  }
  const sync = startSync({
    store: demoStore(model.syncStore, demo),
    baseUrl,
    transport,
    netInfo: NetInfo,
    appState: AppState,
    timers: {
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    },
    onEvent: model.onSyncEvent,
  });
  model.bindEngine(sync.engine);
  return { model, stop: sync.stop };
}
