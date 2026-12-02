import { Text, View } from "react-native";
import { useTheme } from "../theme";
import { fonts, radius, status, type Status } from "../tokens";
import { StatusPill } from "./StatusPill";

export const CHECK_BELOW = 0.5;
const GOOD_FROM = 0.8;

export function confidenceStatus(value: number): Status {
  if (value < CHECK_BELOW) return "serious";
  return value < GOOD_FROM ? "warning" : "good";
}

export function ConfidenceMeter({ value }: { value: number }) {
  const { colors } = useTheme();
  const percent = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <View
        style={{
          flex: 1,
          height: 6,
          borderRadius: radius.tag,
          backgroundColor: colors.border,
          overflow: "hidden",
        }}
      >
        <View
          testID="confidence-fill"
          style={{
            width: `${percent}%`,
            height: 6,
            backgroundColor: status[confidenceStatus(value)],
          }}
        />
      </View>
      <Text style={{ color: colors.text2, fontFamily: fonts.mono, fontSize: 12 }}>
        {`Confidence ${percent}%`}
      </Text>
      {value < CHECK_BELOW ? <StatusPill status="serious" label="Check" /> : null}
    </View>
  );
}
