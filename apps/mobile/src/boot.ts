import NetInfo from "@react-native-community/netinfo";
import { AppState, Platform } from "react-native";
import { systemClock } from "@field/shared";
import { createAppModel, type AppModel } from "./app-model";
import { startSync } from "./sync/start-sync";

const DEFAULT_NATIVE_API = "http://localhost:8787";

function newId(): string {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  return Array.from({ length: 4 }, () =>
    Math.floor(Math.random() * 0x100000000)
      .toString(16)
      .padStart(8, "0"),
  ).join("-");
}

export async function bootApp(): Promise<{ model: AppModel; stop(): void }> {
  const { openExpoDb } = await import("./db/expo-db");
  const db = await openExpoDb("field.db");
  const model = createAppModel({ db, clock: systemClock, newId });
  const baseUrl =
    process.env.EXPO_PUBLIC_API_URL ?? (Platform.OS === "web" ? "" : DEFAULT_NATIVE_API);
  const sync = startSync({
    store: model.syncStore,
    baseUrl,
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
