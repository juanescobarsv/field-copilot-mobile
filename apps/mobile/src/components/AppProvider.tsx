import { useEffect, useState, type ReactNode } from "react";
import { AppContext, useView } from "../app-context";
import type { AppModel } from "../app-model";
import { bootApp } from "../boot";
import { StorageBusyError } from "../db/open-retry";
import { DemoFrame } from "./DemoBanner";
import { ErrorState, Skeleton } from "./states";
import { Panel } from "./Panel";
import { Screen } from "./Screen";

type Boot = { model: AppModel } | { error: { title: string; body: string } } | null;

function describeBootError(error: unknown): { title: string; body: string } {
  return {
    title:
      error instanceof StorageBusyError
        ? "Already open in another tab"
        : "Local storage unavailable",
    body: error instanceof Error ? error.message : String(error),
  };
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<Boot>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    bootApp().then(
      (booted) => {
        if (cancelled) return booted.stop();
        stop = booted.stop;
        setState({ model: booted.model });
      },
      (error: unknown) => {
        if (!cancelled) setState({ error: describeBootError(error) });
      },
    );
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [attempt]);

  const retry = () => {
    setState(null);
    setAttempt((n) => n + 1);
  };

  if (state === null || "error" in state) {
    return (
      <Screen>
        <Panel title="Field Copilot">
          {state === null ? (
            <Skeleton />
          ) : (
            <ErrorState {...state.error} action={{ label: "Retry", onPress: retry }} />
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
