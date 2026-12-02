import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { DEMO_BANNER_TEXT } from "../demo";
import { useTheme } from "../theme";
import { fonts } from "../tokens";

export function DemoBanner() {
  const { colors } = useTheme();
  return (
    <View
      role="status"
      testID="demo-banner"
      style={{
        backgroundColor: colors.raised,
        borderBottomWidth: 1,
        borderBottomColor: colors.border,
        paddingVertical: 8,
        paddingHorizontal: 16,
      }}
    >
      <Text style={{ color: colors.text, fontFamily: fonts.sansMedium, textAlign: "center" }}>
        {DEMO_BANNER_TEXT}
      </Text>
    </View>
  );
}

export function DemoFrame({ demo, children }: { demo: boolean; children: ReactNode }) {
  return (
    <View style={{ flex: 1 }}>
      {demo ? <DemoBanner /> : null}
      <View style={{ flex: 1 }}>{children}</View>
    </View>
  );
}
