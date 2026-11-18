import { Host, TextInput, useNativeState } from "@expo/ui";
import { textFieldStyle } from "@expo/ui/swift-ui/modifiers";
import { useEffect, useRef, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";

import { useChatColors } from "../replay/colors";
import { catalogDesign } from "../replay/catalog-design";

type InputColors = Pick<
  ReturnType<typeof useChatColors>,
  "surface" | "border" | "accent" | "text" | "muted"
>;

const inputModifiers =
  Platform.OS === "ios" ? [textFieldStyle("plain")] : undefined;

export function CatalogTextInput({
  label,
  value,
  setValue,
  placeholder,
  variant,
  maxLength,
  appearance,
}: {
  label: string;
  value: string;
  setValue?: (value: string) => void;
  placeholder?: string;
  variant?: "shortText" | "longText" | "number" | "obscured";
  maxLength?: number;
  appearance?: InputColors;
}) {
  const defaultColors = useChatColors();
  const colors = appearance ?? defaultColors;
  const [focused, setFocused] = useState(false);
  const input = useNativeState(value);
  const pendingEdits = useRef<string[]>([]);

  useEffect(() => {
    // A renderer update can arrive after the native field has advanced.
    const echo = pendingEdits.current.lastIndexOf(value);
    if (echo >= 0) {
      pendingEdits.current.splice(0, echo + 1);
      return;
    }
    pendingEdits.current.length = 0;
    if (input.get() !== value) input.set(value);
  }, [input, value]);

  return (
    <View
      style={[
        styles.field,
        {
          backgroundColor: colors.surface,
          borderColor: focused ? colors.accent : colors.border,
        },
      ]}
    >
      <Host matchContents={{ vertical: true }} ignoreSafeArea="all">
        <TextInput
          accessibilityLabel={label}
          value={input}
          placeholder={placeholder}
          placeholderTextColor={colors.muted}
          cursorColor={colors.accent}
          modifiers={inputModifiers}
          multiline={variant === "longText"}
          secureTextEntry={variant === "obscured"}
          keyboardType={variant === "number" ? "decimal-pad" : undefined}
          onChangeText={
            setValue &&
            ((text) => {
              pendingEdits.current.push(text);
              setValue(text);
            })
          }
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          readOnly={!setValue}
          maxLength={maxLength}
          style={{
            width: "100%",
            paddingVertical: variant === "longText" ? 10 : 0,
          }}
          textStyle={{ color: colors.text, fontSize: catalogDesign.type.body }}
        />
      </Host>
    </View>
  );
}

const styles = StyleSheet.create({
  field: {
    minHeight: catalogDesign.controlHeight,
    justifyContent: "center",
    paddingHorizontal: catalogDesign.spacing.stack,
    borderWidth: 1,
    borderRadius: catalogDesign.radius.control,
    borderCurve: "continuous",
  },
});
