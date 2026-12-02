import { Tabs } from "expo-router";
import { OfflineSwitch } from "../../components";
import { useTheme } from "../../theme";
import { fonts } from "../../tokens";

export default function TabsLayout() {
  const { colors } = useTheme();
  return (
    <Tabs
      screenOptions={{
        headerRight: () => <OfflineSwitch />,
        headerStyle: { backgroundColor: colors.surface },
        headerTintColor: colors.text,
        headerTitleStyle: { fontFamily: fonts.sansMedium },
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border },
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.text2,
        tabBarLabelStyle: { fontFamily: fonts.sansMedium },
      }}
    >
      <Tabs.Screen name="index" options={{ title: "Capture", tabBarButtonTestID: "tab-capture" }} />
      <Tabs.Screen
        name="records"
        options={{ title: "Records", tabBarButtonTestID: "tab-records" }}
      />
      <Tabs.Screen
        name="sync-log"
        options={{ title: "Sync log", tabBarButtonTestID: "tab-sync-log" }}
      />
    </Tabs>
  );
}
