import { Host, Text } from "@expo/ui";
import { createContext } from "react";
import {
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from "react-native";

import { useChatColors } from "./colors";
import { CatalogCardShell } from "./catalog-card-shell";
import { catalogDesign } from "./catalog-design";
import type { A2UIValidationState, Props } from "./catalog-presenter-types";

const tableColumnWidth = 96;
const { spacing, type } = catalogDesign;
export const StackLayout = createContext<
  { horizontal: boolean; stretch: boolean } | undefined
>(undefined);

const alignment = {
  start: "flex-start",
  end: "flex-end",
  center: "center",
  stretch: "stretch",
} as const;
const distribution = {
  start: "flex-start",
  end: "flex-end",
  center: "center",
  spaceBetween: "space-between",
  spaceAround: "space-around",
  spaceEvenly: "space-evenly",
  stretch: "flex-start",
} as const;

export function CatalogStack({
  props,
  renderChild,
  horizontal = false,
}: Props<"Row"> & { horizontal?: boolean }) {
  return (
    <View
      style={{
        flexDirection: horizontal ? "row" : "column",
        alignItems: alignment[props.align ?? "stretch"],
        justifyContent: distribution[props.justify ?? "start"],
        gap: spacing.stack,
      }}
    >
      <StackLayout.Provider
        value={{ horizontal, stretch: props.justify === "stretch" }}
      >
        {props.children.map((child) => renderChild(child.id, child.basePath))}
      </StackLayout.Provider>
    </View>
  );
}

export function CatalogList({ props, renderChild }: Props<"List">) {
  const horizontal = props.direction === "horizontal";
  const { width } = useWindowDimensions();
  const itemWidth = Math.min(240, width * 0.66);
  const children = props.children.map(({ id, basePath }) => {
    const item = renderChild(id, basePath);
    // Native text needs a width proposal even inside a horizontal scroll view.
    return horizontal ? (
      <View key={JSON.stringify([id, basePath])} style={{ width: itemWidth }}>
        {item}
      </View>
    ) : (
      item
    );
  });
  const style = {
    gap: spacing.inline,
    alignItems: alignment[props.align ?? "stretch"],
  } as const;
  // Vertical lists share the transcript scroll. Horizontal lists own their axis.
  return horizontal ? (
    <ScrollView
      horizontal
      nestedScrollEnabled
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={style}
    >
      {children}
    </ScrollView>
  ) : (
    <View style={style}>{children}</View>
  );
}

export function CatalogCard({ props, renderChild }: Props<"Card">) {
  return <CatalogCardShell>{renderChild(props.child)}</CatalogCardShell>;
}

export function CatalogDivider({ props }: Props<"Divider">) {
  const colors = useChatColors();
  return (
    <View
      style={[
        props.axis === "vertical"
          ? styles.verticalDivider
          : styles.horizontalDivider,
        { backgroundColor: colors.border },
      ]}
    />
  );
}

export function CatalogLabel({
  label,
  validation,
}: {
  label?: string;
  validation?: A2UIValidationState;
}) {
  const colors = useChatColors();
  if (!label) return null;
  return (
    <Host matchContents={{ vertical: true }} ignoreSafeArea="all">
      <Text
        textStyle={{
          color:
            validation?.isValid === false ? colors.accentText : colors.text,
          fontWeight: "600",
          fontSize: type.label,
        }}
      >
        {label}
      </Text>
    </Host>
  );
}

export function CatalogTable({ props }: Props<"Table">) {
  const colors = useChatColors();
  function row(values: readonly unknown[], header = false, key?: number) {
    return (
      <View
        key={key}
        style={[
          styles.tableRow,
          { borderBottomColor: colors.border },
          header && { backgroundColor: colors.bubble },
        ]}
      >
        {props.columns.map((_, index) => (
          <View key={index} style={styles.cell}>
            <Host matchContents={{ vertical: true }} ignoreSafeArea="all">
              <Text
                textStyle={{
                  color: colors.text,
                  fontWeight: header ? "700" : "400",
                  fontSize: 14,
                }}
              >
                {typeof values[index] === "string" ? values[index] : ""}
              </Text>
            </Host>
          </View>
        ))}
      </View>
    );
  }
  return (
    <View style={styles.field}>
      <CatalogLabel
        label={typeof props.title === "string" ? props.title : undefined}
      />
      <ScrollView
        horizontal
        nestedScrollEnabled
        contentContainerStyle={{ flexGrow: 1 }}
      >
        {/* Give nested tables a finite cell width before native text is measured. */}
        <View
          style={[
            styles.table,
            {
              minWidth: props.columns.length * tableColumnWidth,
              borderColor: colors.border,
              backgroundColor: colors.surface,
            },
          ]}
        >
          {row(props.columns, true)}
          {props.rows.map((values, index) => row(values, false, index))}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: spacing.compact },
  verticalDivider: {
    minHeight: 24,
    width: StyleSheet.hairlineWidth,
    alignSelf: "stretch",
  },
  horizontalDivider: { height: StyleSheet.hairlineWidth, alignSelf: "stretch" },
  table: {
    flexGrow: 1,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    overflow: "hidden",
  },
  tableRow: {
    flexDirection: "row",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  cell: {
    flexBasis: tableColumnWidth,
    minWidth: tableColumnWidth,
    flexGrow: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    justifyContent: "center",
  },
});
