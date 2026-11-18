import { Button, Column, Host, Text } from "@expo/ui";
import {
  defineA2UICatalog,
  type A2UIPresenterProps,
  type A2UIResolvedProps,
} from "a2ui-react-native-renderer";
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
  | A2UIResolvedProps<z.output<typeof replaySchemas.Card>>
  | A2UIResolvedProps<z.output<typeof legacyReplaySchemas.Card>>;

function RestaurantCard({
  props,
  dispatch,
  theme,
  validation,
  accessibility,
}: A2UIPresenterProps<CardProps>) {
  const colors = useChatColors();
  const { action, focusAction } = props;
  const selected =
    props.placeId !== undefined && props.placeId === props.selectedPlaceId;
  const title = typeof props.name === "string" ? props.name : undefined;
  const content = (
    <Host
      matchContents={{ vertical: true }}
      ignoreSafeArea="all"
      pointerEvents={focusAction ? "none" : "auto"}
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
      {focusAction ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={title}
          accessibilityHint="Shows this place on the map"
          accessibilityState={{ selected }}
          onPress={() => dispatch(focusAction)}
          style={({ pressed }) => [styles.cardBody, pressed && styles.pressed]}
        >
          {content}
        </Pressable>
      ) : (
        <View style={styles.cardBody}>{content}</View>
      )}
      {action && "event" in action && (
        <Host
          matchContents
          ignoreSafeArea="all"
          seedColor={colors.accent}
          style={styles.cardAction}
        >
          <Button
            label={
              accessibility?.label ??
              (action.event.name === "dismiss" ? "Dismiss" : "Choose")
            }
            variant="text"
            disabled={validation?.isValid === false}
            onPress={() => dispatch(action)}
          />
        </Host>
      )}
    </View>
  );
}

type PlaceListProps = A2UIResolvedProps<
  z.output<typeof replaySchemas.PlaceList>
>;

function PlaceList({ props, renderChild }: A2UIPresenterProps<PlaceListProps>) {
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
  | A2UIResolvedProps<z.output<typeof replaySchemas.Preference>>
  | A2UIResolvedProps<z.output<typeof legacyReplaySchemas.Preference>>;

function PreferenceField({ props }: A2UIPresenterProps<PreferenceProps>) {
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
}: A2UIPresenterProps<{
  places?: unknown;
  selectedPlaceId: unknown;
}>) {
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

export const replayCatalog = defineA2UICatalog({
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
      presenter: RestaurantCard,
    },
  },
});

export const legacyReplayCatalog = defineA2UICatalog({
  id: REPLAY_CATALOG_ID,
  themeSchema: replayTheme,
  components: {
    Column: replayCatalog.components.Column,
    PlaceList: replayCatalog.components.PlaceList,
    PlaceMap: {
      schema: legacyReplaySchemas.PlaceMap,
      presenter: PlaceMapPresenter,
    },
    Preference: {
      schema: legacyReplaySchemas.Preference,
      presenter: PreferenceField,
    },
    Card: { schema: legacyReplaySchemas.Card, presenter: RestaurantCard },
  },
});

export const replayV1Catalog = {
  ...replayCatalog,
  components: {
    ...replayCatalog.components,
    Card: { ...replayCatalog.components.Card, checkable: true },
  },
};

export const placeCatalog = defineA2UICatalog({
  id: PLACE_CATALOG_ID,
  components: { PlaceMap: replayCatalog.components.PlaceMap },
});
