import { useEffect, useState, type ReactNode } from "react";
import { AppContext, useView } from "../app-context";
import type { AppModel } from "../app-model";
import { bootApp } from "../boot";
import { DemoFrame } from "./DemoBanner";
import { ErrorState, Skeleton } from "./states";
import { Panel } from "./Panel";
import { Screen } from "./Screen";

type Boot = { model: AppModel } | { error: string } | null;

export function AppProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<Boot>(null);
  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    bootApp().then(
      (booted) => {
        if (cancelled) return booted.stop();
        stop = booted.stop;
        setState({ model: booted.model });
      },
      (error: unknown) =>
        setState({ error: error instanceof Error ? error.message : String(error) }),
    );
    return () => {
      cancelled = true;
      stop?.();
    };
  }, []);

  if (state === null || "error" in state) {
    return (
      <Screen>
        <Panel title="Field Copilot">
          {state === null ? (
            <Skeleton />
          ) : (
            <ErrorState title="Local storage unavailable" body={state.error} />
          )}
        </Panel>
      </Screen>
    );
  }
  return (
    <AppContext.Provider value={state.model}>
      <ModeFrame>{children}</ModeFrame>
    </AppContext.Provider>
  );
}

function ModeFrame({ children }: { children: ReactNode }) {
  return <DemoFrame demo={useView().demo}>{children}</DemoFrame>;
}
