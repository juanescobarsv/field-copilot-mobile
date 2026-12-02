import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useColorScheme } from "react-native";
import { colors, type Palette, type ThemeName } from "./tokens";

const MODES = ["system", "light", "dark"] as const;
export type ThemeMode = (typeof MODES)[number];

function parseMode(value: string | null): ThemeMode {
  return MODES.find((mode) => mode === value) ?? "system";
}

export interface ThemeStorage {
  get(): string | null;
  set(value: ThemeMode): void;
}

const subscribeNever = () => () => {};

const STORAGE_KEY = "field-theme-mode";

export const webThemeStorage: ThemeStorage = {
  get: () => globalThis.localStorage?.getItem(STORAGE_KEY) ?? null,
  set: (value) => globalThis.localStorage?.setItem(STORAGE_KEY, value),
};

interface ThemeValue {
  mode: ThemeMode;
  name: ThemeName;
  colors: Palette;
  setMode: (mode: ThemeMode) => void;
}

const ThemeContext = createContext<ThemeValue | null>(null);

export function ThemeProvider({
  children,
  storage = webThemeStorage,
}: {
  children: ReactNode;
  storage?: ThemeStorage;
}) {
  const live = useColorScheme();
  const mounted = useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );
  const system = mounted ? live : "light";
  const [mode, setMode] = useState<ThemeMode>(() => parseMode(storage.get()));
  useEffect(() => storage.set(mode), [storage, mode]);

  const value = useMemo<ThemeValue>(() => {
    const name: ThemeName = mode === "system" ? (system === "light" ? "light" : "dark") : mode;
    return { mode, name, colors: colors[name], setMode };
  }, [mode, system]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeValue {
  const value = useContext(ThemeContext);
  if (!value) throw new Error("useTheme must be used inside ThemeProvider");
  return value;
}
