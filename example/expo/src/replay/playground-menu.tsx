import { MenuView, type MenuAction } from "@expo/ui/community/menu";
import { SymbolView } from "expo-symbols";
import { useState } from "react";
import {
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ChatIconButton, GlassPill } from "./chat-chrome";
import { useChatColors } from "./colors";

type Props = {
  actions: MenuAction[];
  glass: boolean;
  onAction: (id: string) => void;
};

export function PlaygroundMenu({ actions, glass, onAction }: Props) {
  const colors = useChatColors();
  if (Platform.OS === "web") {
    return <WebMenu actions={actions} glass={glass} onAction={onAction} />;
  }

  return (
    <MenuView
      style={styles.trigger}
      actions={actions}
      onPressAction={({ nativeEvent }) => onAction(nativeEvent.event)}
    >
      <GlassPill glass={glass} style={styles.trigger}>
        <View
          accessible
          accessibilityRole="button"
          accessibilityLabel="Playground options"
          style={styles.icon}
        >
          <SymbolView
            name={{ ios: "ellipsis", android: "more_horiz", web: "more_horiz" }}
            size={19}
            weight="semibold"
            tintColor={colors.text}
          />
        </View>
      </GlassPill>
    </MenuView>
  );
}

function WebMenu({ actions, glass, onAction }: Props) {
  const colors = useChatColors();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  return (
    <>
      <GlassPill glass={glass}>
        <ChatIconButton
          label="Playground options"
          icon={{ web: "more_horiz" }}
          onPress={() => setOpen(true)}
        />
      </GlassPill>
      <Modal visible={open} transparent onRequestClose={() => setOpen(false)}>
        <View style={styles.backdrop}>
          <Pressable
            accessibilityLabel="Close playground options"
            accessibilityRole="button"
            style={StyleSheet.absoluteFill}
            onPress={() => setOpen(false)}
          />
          <View
            style={[
              styles.popup,
              {
                top: insets.top + 58,
                backgroundColor: colors.surface,
                borderColor: colors.border,
              },
            ]}
          >
            {actions
              .flatMap((action) => action.subactions ?? [action])
              .map((action) => (
                <Pressable
                  key={action.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: action.state === "on" }}
                  style={styles.item}
                  onPress={() => {
                    setOpen(false);
                    onAction(action.id ?? action.title);
                  }}
                >
                  <Text style={{ color: colors.text }}>
                    {action.title}
                    {action.state === "on" ? " ✓" : ""}
                  </Text>
                </Pressable>
              ))}
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  trigger: { width: 50, height: 46 },
  icon: { flex: 1, alignItems: "center", justifyContent: "center" },
  backdrop: { flex: 1, backgroundColor: "rgba(0, 0, 0, 0.18)" },
  popup: {
    position: "absolute",
    right: 16,
    width: 226,
    padding: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
  },
  item: { minHeight: 44, justifyContent: "center", paddingHorizontal: 12 },
});
