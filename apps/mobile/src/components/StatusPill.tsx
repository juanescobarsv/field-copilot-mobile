import { Text, View } from "react-native";
import { useTheme } from "../theme";
import { fonts, radius, status as statusColors, type Status } from "../tokens";

export const STATUS_PRESENTATION: Record<Status, { icon: string; label: string }> = {
  good: { icon: "✓", label: "Good" },
  warning: { icon: "!", label: "Warning" },
  serious: { icon: "▲", label: "Serious" },
  critical: { icon: "✕", label: "Critical" },
};

export function StatusPill({ status, label }: { status: Status; label?: string }) {
  const { colors } = useTheme();
  const presentation = STATUS_PRESENTATION[status];
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: radius.tag,
        borderWidth: 1,
        borderColor: statusColors[status],
        backgroundColor: colors.raised,
      }}
    >
      <Text
        testID="status-icon"
        style={{ color: statusColors[status], fontFamily: fonts.mono, fontSize: 12 }}
      >
        {presentation.icon}
      </Text>
      <Text
        testID="status-label"
        style={{ color: colors.text, fontFamily: fonts.sansMedium, fontSize: 12 }}
      >
        {label ?? presentation.label}
      </Text>
    </View>
  );
}
