export type ThemeName = "light" | "dark";

export interface Palette {
  bg: string;
  surface: string;
  raised: string;
  border: string;
  borderStrong: string;
  text: string;
  text2: string;
  text3: string;
  accent: string;
  onAccent: string;
}

export const status = {
  good: "#0aac23",
  warning: "#fbb315",
  serious: "#f18a59",
  critical: "#dc3c3d",
} as const;

export type Status = keyof typeof status;

export const colors: Record<ThemeName, Palette> = {
  dark: {
    bg: "#0b0b0c",
    surface: "#111113",
    raised: "#18181b",
    border: "#232327",
    borderStrong: "#313137",
    text: "#ededef",
    text2: "#a3a3ad",
    text3: "#80808b",
    accent: "#8c96ff",
    onAccent: "#0b0b0c",
  },
  light: {
    bg: "#fbfbfc",
    surface: "#ffffff",
    raised: "#f3f3f5",
    border: "#e7e7eb",
    borderStrong: "#d5d5db",
    text: "#111113",
    text2: "#55555f",
    text3: "#6b6b76",
    accent: "#4450d6",
    onAccent: "#ffffff",
  },
};

export const radius = { code: 3, tag: 4, control: 6, panel: 8 } as const;
export const size = { row: 34, panelHeader: 36, touch: 44 } as const;
export const fonts = {
  sans: "Geist_400Regular",
  sansMedium: "Geist_500Medium",
  mono: "GeistMono_400Regular",
} as const;

/** "in_progress" reads as "In progress". */
export const statusLabel = (value: string): string =>
  `${value.charAt(0).toUpperCase()}${value.slice(1)}`.replaceAll("_", " ");
