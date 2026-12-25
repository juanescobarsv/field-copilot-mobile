import "../global.css";
import { Geist_400Regular, Geist_500Medium } from "@expo-google-fonts/geist";
import { GeistMono_400Regular } from "@expo-google-fonts/geist-mono";
import { useFonts } from "expo-font";
import { DefaultTheme, Stack, ThemeProvider as NavigationThemeProvider } from "expo-router";
import Head from "expo-router/head";
import { useMemo, type ReactNode } from "react";
import { AppProvider } from "../components/AppProvider";
import { ThemeProvider, useTheme } from "../theme";

const DESCRIPTION =
  "Offline-first Expo app that turns dictated field updates into structured work orders, with deterministic sync conflict resolution.";

/** A route that is still loading renders nothing, so the navigator's own background is what shows. */
function NavigationTheme({ children }: { children: ReactNode }) {
  const { name, colors } = useTheme();
  const theme = useMemo(
    () => ({
      ...DefaultTheme,
      dark: name === "dark",
      colors: {
        ...DefaultTheme.colors,
        primary: colors.accent,
        background: colors.bg,
        card: colors.surface,
        text: colors.text,
        border: colors.border,
      },
    }),
    [name, colors],
  );
  return <NavigationThemeProvider value={theme}>{children}</NavigationThemeProvider>;
}

export default function RootLayout() {
  const [loaded, error] = useFonts({ Geist_400Regular, Geist_500Medium, GeistMono_400Regular });
  if (!loaded && !error) return null;
  return (
    <ThemeProvider>
      <Head>
        <title>Field Copilot</title>
        <meta name="description" content={DESCRIPTION} />
        <meta property="og:type" content="website" />
        <meta property="og:title" content="Field Copilot" />
        <meta property="og:description" content={DESCRIPTION} />
        <meta property="og:image" content="/og.png" />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content="Field Copilot" />
        <meta name="twitter:description" content={DESCRIPTION} />
        <meta name="twitter:image" content="/og.png" />
      </Head>
      <AppProvider>
        <NavigationTheme>
          <Stack screenOptions={{ headerShown: false }} />
        </NavigationTheme>
      </AppProvider>
    </ThemeProvider>
  );
}
