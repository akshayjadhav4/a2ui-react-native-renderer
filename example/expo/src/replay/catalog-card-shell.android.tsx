import { Host, RNHostView, Shape, Surface } from "@expo/ui/jetpack-compose";
import { fillMaxWidth } from "@expo/ui/jetpack-compose/modifiers";
import type { ReactNode } from "react";
import { View } from "react-native";
import { catalogDesign } from "./catalog-design";
import { useChatColors } from "./colors";

const radius = catalogDesign.radius.card;
const cardShape = Shape.RoundedCorner({
  cornerRadii: {
    topStart: radius,
    topEnd: radius,
    bottomStart: radius,
    bottomEnd: radius,
  },
});

export function CatalogCardShell({ children }: { children: ReactNode }) {
  const colors = useChatColors();
  return (
    <Host matchContents={{ vertical: true }}>
      <Surface
        color={colors.surface}
        contentColor={colors.text}
        border={{ width: 1, color: colors.border }}
        shape={cardShape}
        modifiers={[fillMaxWidth()]}
      >
        <RNHostView matchContents={{ vertical: true }}>
          <View style={{ padding: catalogDesign.spacing.inset }}>
            {children}
          </View>
        </RNHostView>
      </Surface>
    </Host>
  );
}
