import type { ReactNode } from "react";
import { View } from "react-native";
import { useTheme } from "../theme";

export function Screen({ children, testID }: { children: ReactNode; testID?: string }) {
  const { colors } = useTheme();
  return (
    <View testID={testID} role="main" style={{ flex: 1, backgroundColor: colors.bg, padding: 16 }}>
      <View style={{ flex: 1, width: "100%", maxWidth: 880, alignSelf: "center", gap: 12 }}>
        {children}
      </View>
    </View>
  );
}
