import "../global.css";
import { Geist_400Regular, Geist_500Medium } from "@expo-google-fonts/geist";
import { GeistMono_400Regular } from "@expo-google-fonts/geist-mono";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import Head from "expo-router/head";
import { AppProvider } from "../components/AppProvider";
import { ThemeProvider } from "../theme";

export default function RootLayout() {
  const [loaded, error] = useFonts({ Geist_400Regular, Geist_500Medium, GeistMono_400Regular });
  if (!loaded && !error) return null;
  return (
    <ThemeProvider>
      <Head>
        <title>Field Copilot</title>
      </Head>
      <AppProvider>
        <Stack screenOptions={{ headerShown: false }} />
      </AppProvider>
    </ThemeProvider>
  );
}
