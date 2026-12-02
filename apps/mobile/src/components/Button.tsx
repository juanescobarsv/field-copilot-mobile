import { Pressable, Text } from "react-native";
import { useTheme } from "../theme";
import { fonts, radius, size } from "../tokens";

interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: "primary" | "secondary";
  disabled?: boolean;
  testID?: string;
}

export function Button({
  label,
  onPress,
  variant = "primary",
  disabled = false,
  testID,
}: ButtonProps) {
  const { colors } = useTheme();
  const primary = variant === "primary";
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        minHeight: size.touch,
        paddingHorizontal: 16,
        borderRadius: radius.control,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: primary ? colors.accent : colors.raised,
        borderWidth: 1,
        borderColor: primary ? colors.accent : colors.borderStrong,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Text
        style={{
          color: primary ? colors.onAccent : colors.text,
          fontFamily: fonts.sansMedium,
          fontSize: 14,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}
