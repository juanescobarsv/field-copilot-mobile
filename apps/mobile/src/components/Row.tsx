import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { useTheme } from "../theme";
import { fonts, size } from "../tokens";

interface RowProps {
  label: string;
  value?: string;
  trailing?: ReactNode;
  onPress?: () => void;
  testID?: string;
}

export function Row({ label, value, trailing, onPress, testID }: RowProps) {
  const { colors } = useTheme();
  const labelStyle = { color: colors.text, fontFamily: fonts.sans, fontSize: 14 } as const;
  const detail = value ? (
    <Text style={{ color: colors.text2, fontFamily: fonts.mono, fontSize: 12 }}>{value}</Text>
  ) : null;
  const style = {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 8,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  };
  if (!onPress)
    return (
      <View style={{ ...style, minHeight: size.row }}>
        <Text style={{ ...labelStyle, flex: 1 }}>{label}</Text>
        {detail}
        {trailing}
      </View>
    );
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      style={{ ...style, minHeight: size.touch, paddingVertical: 8 }}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={labelStyle}>{label}</Text>
        {detail}
      </View>
      {trailing}
    </Pressable>
  );
}
