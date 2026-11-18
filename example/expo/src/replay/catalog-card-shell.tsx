import { Column, Host, RNHostView } from "@expo/ui";
import { background, shapes, strokeBorder } from "@expo/ui/swift-ui/modifiers";
import type { ReactNode } from "react";
import { Platform, View } from "react-native";
import { catalogDesign } from "./catalog-design";
import { useChatColors } from "./colors";

const cornerRadius = catalogDesign.radius.card;
const cardShape = shapes.roundedRectangle({ cornerRadius });

export function CatalogCardShell({ children }: { children: ReactNode }) {
  const colors = useChatColors();
  const style = {
    width: "100%",
    padding: catalogDesign.spacing.inset,
  } as const;
  return (
    <Host matchContents={{ vertical: true }} ignoreSafeArea="all">
      <Column
        style={
          Platform.OS === "ios"
            ? style
            : {
                ...style,
                backgroundColor: colors.surface,
                borderColor: colors.border,
                borderWidth: 1,
                borderRadius: cornerRadius,
              }
        }
        modifiers={
          Platform.OS === "ios"
            ? [
                background(colors.surface, cardShape),
                strokeBorder({
                  shape: "roundedRectangle",
                  cornerRadius,
                  content: colors.border,
                  style: { lineWidth: 1 },
                }),
              ]
            : undefined
        }
      >
        <RNHostView matchContents={{ vertical: true }}>
          <View>{children}</View>
        </RNHostView>
      </Column>
    </Host>
  );
}
