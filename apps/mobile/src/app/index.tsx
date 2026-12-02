import { Text, View } from "react-native";

export default function Home() {
  return (
    <View
      style={{
        flex: 1,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "#0b0d10",
      }}
    >
      <Text accessibilityRole="header" style={{ color: "#e7e9ec", fontSize: 20 }}>
        Field Copilot
      </Text>
    </View>
  );
}
