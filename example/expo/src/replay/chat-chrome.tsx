import {
  GlassView,
  isGlassEffectAPIAvailable,
  isLiquidGlassAvailable,
} from "expo-glass-effect";
import { SymbolView, type SymbolViewProps } from "expo-symbols";
import { useEffect, useState, type ReactNode } from "react";
import {
  AccessibilityInfo,
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { useChatColors } from "./colors";

export function useChatGlass() {
  const [reduceTransparency, setReduceTransparency] = useState(true);
  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceTransparencyEnabled()
      .then((enabled) => {
        if (mounted) setReduceTransparency(enabled);
      })
      .catch(() => {});
    const subscription = AccessibilityInfo.addEventListener(
      "reduceTransparencyChanged",
      setReduceTransparency,
    );
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  return (
    !reduceTransparency &&
    isLiquidGlassAvailable() &&
    isGlassEffectAPIAvailable()
  );
}

export function GlassPill({
  glass,
  children,
  style,
}: {
  glass: boolean;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const colors = useChatColors();
  if (glass) {
    return (
      <GlassView
        isInteractive
        glassEffectStyle="regular"
        style={[styles.pill, style]}
      >
        {children}
      </GlassView>
    );
  }

  return (
    <View
      style={[
        styles.pill,
        styles.solidPill,
        { backgroundColor: colors.surface, borderColor: colors.border },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function ChatIconButton({
  label,
  icon,
  onPress,
  disabled = false,
  primary = false,
}: {
  label: string;
  icon: SymbolViewProps["name"];
  onPress: () => void;
  disabled?: boolean;
  primary?: boolean;
}) {
  const colors = useChatColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.target, pressed && styles.pressed]}
    >
      <View
        style={[
          styles.icon,
          primary && {
            backgroundColor: disabled ? colors.bubble : colors.accent,
          },
        ]}
      >
        <SymbolView
          name={icon}
          size={19}
          weight="semibold"
          tintColor={
            primary ? (disabled ? colors.muted : colors.onAccent) : colors.text
          }
        />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pill: {
    borderRadius: 30,
    boxShadow: "0 5px 18px rgba(20, 22, 32, 0.12)",
  },
  solidPill: { borderWidth: StyleSheet.hairlineWidth },
  target: {
    width: 46,
    height: 46,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { opacity: 0.55 },
  icon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
  },
});
