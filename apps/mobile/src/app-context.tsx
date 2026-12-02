import { createContext, useContext } from "react";
import { useStore } from "zustand";
import type { WorkOrder } from "@field/shared";
import type { AppModel, ViewState } from "./app-model";

export const AppContext = createContext<AppModel | null>(null);

export function useApp(): AppModel {
  const model = useContext(AppContext);
  if (!model) throw new Error("AppContext is missing");
  return model;
}

export function useView(): ViewState {
  return useStore(useApp().view);
}

export function useOrders(): WorkOrder[] {
  return useStore(useApp().local, (s) => s.orders);
}
