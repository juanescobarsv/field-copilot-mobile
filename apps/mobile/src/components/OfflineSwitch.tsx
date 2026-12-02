import { Pressable, Text, View } from "react-native";
import { useApp, useView } from "../app-context";
import { useTheme } from "../theme";
import { fonts, radius, size } from "../tokens";

export function OfflineSwitch() {
  const model = useApp();
  const { offline } = useView();
  const { colors } = useTheme();
  return (
    <Pressable
      testID="offline-switch"
      accessibilityRole="switch"
      aria-checked={offline}
      accessibilityLabel="Offline mode"
      onPress={() => model.setOffline(!offline)}
      style={{
        minHeight: size.touch,
        minWidth: size.touch,
        marginRight: 12,
        paddingHorizontal: 12,
        borderRadius: radius.control,
        borderWidth: 1,
        borderColor: colors.borderStrong,
        backgroundColor: offline ? colors.raised : "transparent",
        justifyContent: "center",
      }}
    >
      <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
        <Text style={{ color: colors.text, fontFamily: fonts.sansMedium, fontSize: 14 }}>
          {offline ? "● Offline" : "○ Online"}
        </Text>
      </View>
    </Pressable>
  );
}
