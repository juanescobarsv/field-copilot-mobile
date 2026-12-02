import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { useTheme } from "../theme";
import { fonts, radius, size } from "../tokens";

export function Panel({ title, children }: { title: string; children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        backgroundColor: colors.surface,
        borderColor: colors.border,
        borderWidth: 1,
        borderRadius: radius.panel,
        overflow: "hidden",
      }}
    >
      <View
        style={{
          height: size.panelHeader,
          justifyContent: "center",
          paddingHorizontal: 12,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
        }}
      >
        <Text
          accessibilityRole="header"
          style={{ color: colors.text2, fontFamily: fonts.sansMedium, fontSize: 12 }}
        >
          {title}
        </Text>
      </View>
      {children}
    </View>
  );
}
