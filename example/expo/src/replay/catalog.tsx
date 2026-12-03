import { Button, Column, Host, Text } from "@expo/ui";
import {
  defineA2UICatalog,
  type A2UIPresenterProps,
  type A2UIResolvedProps,
} from "a2ui-react-native-renderer/v0_9";
import {
  defineA2UICatalog as defineCurrentCatalog,
  type A2UIPresenterProps as CurrentPresenterProps,
  type A2UIResolvedProps as CurrentResolvedProps,
  type A2UIAccessibility,
  type A2UIValidationState,
} from "a2ui-react-native-renderer/v1";
import { createContext, useContext, useEffect } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text as NativeText,
  View,
} from "react-native";
import type { z } from "zod";

import {
  legacyReplaySchemas,
  placeSchema,
  PLACE_CATALOG_ID,
  REPLAY_CATALOG_ID,
  replaySchemas,
  replayTheme,
} from "./contract.mjs";
import { CatalogTextInput } from "../components/catalog-text-input";
import { PlaceMap } from "./place-map";
import { useChatColors } from "./colors";

export const ReplayListScrollContext = createContext<(active: boolean) => void>(
  () => {},
);

type CardProps =
  | CurrentResolvedProps<z.output<typeof replaySchemas.Card>>
  | A2UIResolvedProps<z.output<typeof legacyReplaySchemas.Card>>;

function RestaurantCard({
  props,
  onChoose,
  onFocus,
  actionName,
  theme,
  validation,
  accessibility,
}: {
  props: Omit<CardProps, "action" | "focusAction">;
  onChoose?: (() => void) | undefined;
  onFocus?: (() => void) | undefined;
  actionName?: string | undefined;
  theme?: Readonly<Record<string, unknown>> | undefined;
  validation?: A2UIValidationState | undefined;
  accessibility?: A2UIAccessibility | undefined;
}) {
  const colors = useChatColors();
  const selected =
    props.placeId !== undefined && props.placeId === props.selectedPlaceId;
  const title = typeof props.name === "string" ? props.name : undefined;
  const content = (
    <Host
      matchContents={{ vertical: true }}
      ignoreSafeArea="all"
      pointerEvents={onFocus ? "none" : "auto"}
    >
      <Column spacing={6}>
        <Text
          textStyle={{
            color:
              typeof theme?.cardAccent === "string"
                ? theme.cardAccent
                : colors.accentText,
            fontSize: 12,
            fontWeight: "600",
          }}
        >
          {typeof props.details === "string" ? props.details : undefined}
        </Text>
        <Text
          textStyle={{ color: colors.text, fontSize: 18, fontWeight: "700" }}
        >
          {title}
        </Text>
        <Text
          textStyle={{ color: colors.text, fontSize: 14, fontWeight: "600" }}
        >
          {typeof props.price === "string" ? props.price : undefined}
        </Text>
        <Text textStyle={{ color: colors.muted, fontSize: 15, lineHeight: 21 }}>
          {typeof props.description === "string"
            ? props.description
            : undefined}
        </Text>
        {validation?.isPending && <Text>Checking availability…</Text>}
        {validation?.results.map((result, index) =>
          !result.valid && result.message ? (
            <Text key={index} textStyle={{ color: colors.muted }}>
              {result.message}
            </Text>
          ) : null,
        )}
      </Column>
    </Host>
  );
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: selected ? colors.bubble : colors.surface,
          borderColor: selected ? colors.accent : colors.border,
        },
      ]}
    >
      {onFocus ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={title}
          accessibilityHint="Shows this place on the map"
          accessibilityState={{ selected }}
          onPress={onFocus}
          style={({ pressed }) => [styles.cardBody, pressed && styles.pressed]}
        >
          {content}
        </Pressable>
      ) : (
        <View style={styles.cardBody}>{content}</View>
      )}
      {onChoose && (
        <Host
          matchContents
          ignoreSafeArea="all"
          seedColor={colors.accent}
          style={styles.cardAction}
        >
          <Button
            label={
              accessibility?.label ??
              (actionName === "dismiss" ? "Dismiss" : "Choose")
            }
            variant="text"
            disabled={validation?.isValid === false}
            onPress={onChoose}
          />
        </Host>
      )}
    </View>
  );
}

function CurrentRestaurantCard({
  props,
  dispatch,
  ...rest
}: CurrentPresenterProps<
  CurrentResolvedProps<z.output<typeof replaySchemas.Card>>
>) {
  const { action, focusAction } = props;
  return (
    <RestaurantCard
      {...rest}
      props={props}
      onFocus={focusAction && (() => dispatch(focusAction))}
      onChoose={
        action && "event" in action ? () => dispatch(action) : undefined
      }
      actionName={action && "event" in action ? action.event.name : undefined}
    />
  );
}

function LegacyRestaurantCard({
  props,
  dispatch,
  ...rest
}: A2UIPresenterProps<
  A2UIResolvedProps<z.output<typeof legacyReplaySchemas.Card>>
>) {
  const { action, focusAction } = props;
  return (
    <RestaurantCard
      {...rest}
      props={props}
      onFocus={focusAction && (() => dispatch(focusAction))}
      onChoose={
        action && "event" in action ? () => dispatch(action) : undefined
      }
      actionName={action && "event" in action ? action.event.name : undefined}
    />
  );
}

type PlaceListProps = A2UIResolvedProps<
  z.output<typeof replaySchemas.PlaceList>
>;

function PlaceList({
  props,
  renderChild,
}: Pick<A2UIPresenterProps<PlaceListProps>, "props" | "renderChild">) {
  const colors = useChatColors();
  const setScrollingResults = useContext(ReplayListScrollContext);
  useEffect(() => () => setScrollingResults(false), [setScrollingResults]);
  return (
    <View
      style={[
        styles.placeList,
        { backgroundColor: colors.bubble, borderColor: colors.border },
      ]}
    >
      <NativeText
        accessibilityRole="header"
        style={[
          styles.placeListTitle,
          { color: colors.text, borderColor: colors.border },
        ]}
      >
        Restaurants
      </NativeText>
      <ScrollView
        style={styles.placeListViewport}
        contentContainerStyle={styles.placeListContent}
        nestedScrollEnabled
        persistentScrollbar
        keyboardShouldPersistTaps="handled"
        onTouchStart={() => setScrollingResults(true)}
        onTouchEnd={() => setScrollingResults(false)}
        onTouchCancel={() => setScrollingResults(false)}
      >
        {props.children.map((child) => renderChild(child.id, child.basePath))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  placeList: {
    borderWidth: 1,
    borderRadius: 16,
    overflow: "hidden",
  },
  placeListTitle: {
    paddingVertical: 8,
    paddingHorizontal: 13,
    borderBottomWidth: StyleSheet.hairlineWidth,
    fontSize: 14,
    fontWeight: "600",
  },
  placeListViewport: { maxHeight: 218 },
  placeListContent: { padding: 8, paddingEnd: 12, gap: 6 },
  card: { borderWidth: 1, borderRadius: 13 },
  cardBody: { paddingHorizontal: 13, paddingTop: 11, paddingBottom: 5 },
  cardAction: { alignSelf: "flex-start", marginHorizontal: 8, marginBottom: 4 },
  pressed: { opacity: 0.7 },
});

type PreferenceProps =
  | CurrentResolvedProps<z.output<typeof replaySchemas.Preference>>
  | A2UIResolvedProps<z.output<typeof legacyReplaySchemas.Preference>>;

function PreferenceField({ props }: { props: PreferenceProps }) {
  const { setValue } = props as PreferenceProps & {
    setValue?: (value: string) => void;
  };
  return (
    <CatalogTextInput
      label="Dinner preference"
      placeholder="Add a preference"
      value={typeof props.value === "string" ? props.value : ""}
      setValue={setValue}
      maxLength={120}
    />
  );
}

function PlaceMapPresenter({
  props,
}: {
  props: { places?: unknown; selectedPlaceId: unknown };
}) {
  const parsed = placeSchema.array().safeParse(props.places);
  const selectedPlaceId =
    typeof props.selectedPlaceId === "string"
      ? props.selectedPlaceId
      : undefined;
  const { setSelectedPlaceId } = props as typeof props & {
    setSelectedPlaceId?: (id: string) => void;
  };
  return parsed.success ? (
    <PlaceMap
      places={parsed.data}
      selectedPlaceId={selectedPlaceId}
      onSelect={setSelectedPlaceId}
    />
  ) : null;
}

export const replayCatalog = defineCurrentCatalog({
  id: REPLAY_CATALOG_ID,
  components: {
    Column: {
      schema: replaySchemas.Column,
      presenter: ({ props, renderChild }) => (
        <View style={{ gap: 10 }}>
          {props.children.map((child) => renderChild(child.id, child.basePath))}
        </View>
      ),
    },
    PlaceMap: { schema: replaySchemas.PlaceMap, presenter: PlaceMapPresenter },
    PlaceList: { schema: replaySchemas.PlaceList, presenter: PlaceList },
    Preference: {
      schema: replaySchemas.Preference,
      presenter: PreferenceField,
    },
    Card: {
      schema: replaySchemas.Card,
      presenter: CurrentRestaurantCard,
    },
  },
});

export const legacyReplayCatalog = defineA2UICatalog({
  id: REPLAY_CATALOG_ID,
  themeSchema: replayTheme,
  components: {
    Column: {
      schema: replaySchemas.Column,
      presenter: ({ props, renderChild }) => (
        <View style={{ gap: 10 }}>
          {props.children.map((child) => renderChild(child.id, child.basePath))}
        </View>
      ),
    },
    PlaceList: { schema: replaySchemas.PlaceList, presenter: PlaceList },
    PlaceMap: {
      schema: legacyReplaySchemas.PlaceMap,
      presenter: PlaceMapPresenter,
    },
    Preference: {
      schema: legacyReplaySchemas.Preference,
      presenter: PreferenceField,
    },
    Card: { schema: legacyReplaySchemas.Card, presenter: LegacyRestaurantCard },
  },
});

export const replayV1Catalog = {
  ...replayCatalog,
  components: {
    ...replayCatalog.components,
    Card: { ...replayCatalog.components.Card, checkable: true },
  },
};

export const placeCatalog = defineCurrentCatalog({
  id: PLACE_CATALOG_ID,
  components: { PlaceMap: replayCatalog.components.PlaceMap },
});
