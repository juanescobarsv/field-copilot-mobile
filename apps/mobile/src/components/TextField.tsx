import { Text, TextInput, View } from "react-native";
import { useTheme } from "../theme";
import { fonts, radius, size } from "../tokens";

interface TextFieldProps {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  testID?: string;
}

export function TextField({ label, value, onChangeText, placeholder, testID }: TextFieldProps) {
  const { colors } = useTheme();
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ color: colors.text2, fontFamily: fonts.sansMedium, fontSize: 12 }}>
        {label}
      </Text>
      <TextInput
        testID={testID}
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.text3}
        style={{
          minHeight: size.touch,
          paddingHorizontal: 12,
          borderRadius: radius.control,
          borderWidth: 1,
          borderColor: colors.borderStrong,
          backgroundColor: colors.surface,
          color: colors.text,
          fontFamily: fonts.sans,
          fontSize: 14,
        }}
      />
    </View>
  );
}
