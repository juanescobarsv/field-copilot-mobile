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
  const content = (
    <>
      <Text style={{ flex: 1, color: colors.text, fontFamily: fonts.sans, fontSize: 14 }}>
        {label}
      </Text>
      {value ? (
        <Text style={{ color: colors.text2, fontFamily: fonts.mono, fontSize: 12 }}>{value}</Text>
      ) : null}
      {trailing}
    </>
  );
  const style = {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 8,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  };
  if (!onPress) return <View style={{ ...style, minHeight: size.row }}>{content}</View>;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      style={{ ...style, minHeight: size.touch }}
    >
      {content}
    </Pressable>
  );
}
