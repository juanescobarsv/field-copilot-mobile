import { Text, View } from "react-native";
import { useTheme } from "../theme";
import { fonts, radius } from "../tokens";
import { Button } from "./Button";
import { StatusPill } from "./StatusPill";

export function Skeleton({ rows = 3 }: { rows?: number }) {
  const { colors } = useTheme();
  return (
    <View
      testID="skeleton"
      accessibilityLabel="Loading"
      aria-busy
      style={{ gap: 1, backgroundColor: colors.surface }}
    >
      {Array.from({ length: rows }, (_, i) => (
        <View
          key={i}
          style={{
            minHeight: 44,
            justifyContent: "center",
            paddingHorizontal: 12,
            borderBottomWidth: 1,
            borderBottomColor: colors.border,
          }}
        >
          <View
            style={{
              height: 12,
              width: i % 2 === 0 ? "60%" : "40%",
              borderRadius: radius.tag,
              backgroundColor: colors.raised,
            }}
          />
        </View>
      ))}
    </View>
  );
}

export function EmptyState({ title, body }: { title: string; body: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ padding: 16, gap: 4 }}>
      <Text style={{ color: colors.text, fontFamily: fonts.sansMedium, fontSize: 14 }}>
        {title}
      </Text>
      <Text style={{ color: colors.text2, fontFamily: fonts.sans, fontSize: 13 }}>{body}</Text>
    </View>
  );
}

export function ErrorState({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: { label: string; onPress: () => void };
}) {
  const { colors } = useTheme();
  return (
    <View accessibilityRole="alert" style={{ padding: 12, gap: 8, alignItems: "flex-start" }}>
      <StatusPill status="critical" label={title} />
      <Text style={{ color: colors.text2, fontFamily: fonts.sans, fontSize: 13 }}>{body}</Text>
      {action ? <Button label={action.label} variant="secondary" onPress={action.onPress} /> : null}
    </View>
  );
}

export function SampleBadge() {
  const { colors } = useTheme();
  return (
    <View
      accessibilityLabel="Sample data"
      style={{
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: radius.tag,
        borderWidth: 1,
        borderColor: colors.borderStrong,
        backgroundColor: colors.raised,
      }}
    >
      <Text style={{ color: colors.text2, fontFamily: fonts.sansMedium, fontSize: 12 }}>
        Sample
      </Text>
    </View>
  );
}
