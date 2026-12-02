import { Link } from "expo-router";
import { Text } from "react-native";
import { Screen } from "../components";
import { useTheme } from "../theme";
import { fonts, size } from "../tokens";

export default function NotFound() {
  const { colors } = useTheme();
  return (
    <Screen testID="not-found">
      <Text
        accessibilityRole="header"
        style={{ color: colors.text, fontFamily: fonts.sansMedium, fontSize: 20 }}
      >
        Page not found
      </Text>
      <Text style={{ color: colors.text2, fontFamily: fonts.sans, fontSize: 14 }}>
        This address does not match a screen in Field Copilot.
      </Text>
      <Link
        href="/"
        accessibilityRole="link"
        style={{
          color: colors.accent,
          fontFamily: fonts.sansMedium,
          fontSize: 14,
          minHeight: size.touch,
          textDecorationLine: "underline",
        }}
      >
        Go to Capture
      </Link>
    </Screen>
  );
}
