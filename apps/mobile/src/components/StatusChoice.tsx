import { Text, View } from "react-native";
import { WorkOrderStatus } from "@field/shared";
import { useTheme } from "../theme";
import { fonts } from "../tokens";
import { Button } from "./Button";

export function StatusChoice({ value, onChange }: { value: string; onChange(v: string): void }) {
  const { colors } = useTheme();
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ color: colors.text2, fontFamily: fonts.sansMedium, fontSize: 12 }}>
        Status
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {WorkOrderStatus.options.map((s) => (
          <Button
            key={s}
            label={s === value ? `✓ ${s}` : s}
            variant={s === value ? "primary" : "secondary"}
            onPress={() => onChange(s)}
          />
        ))}
      </View>
    </View>
  );
}
