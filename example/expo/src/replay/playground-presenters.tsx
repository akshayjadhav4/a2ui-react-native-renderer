import {
  BottomSheet,
  Button,
  Checkbox,
  Column,
  Host,
  RNHostView,
  Row,
  ScrollView as NativeScrollView,
  Slider,
  Text,
} from "@expo/ui";
import { SegmentedControl } from "@expo/ui/community/segmented-control";
import { semantics } from "@expo/ui/jetpack-compose/modifiers";
import { accessibilityAddTraits } from "@expo/ui/swift-ui/modifiers";
import { defineA2UICatalog } from "a2ui-react-native-renderer";
import { SymbolView, type SymbolViewProps } from "expo-symbols";
import { createContext, useContext, useState, type ReactNode } from "react";
import {
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text as NativeText,
  useWindowDimensions,
  View,
} from "react-native";

import {
  PLAYGROUND_CATALOG_ID,
  playgroundChecks,
  playgroundSchemas,
} from "../agent/playground-catalog.mjs";
import { catalogIcons } from "../agent/catalog-icons.mjs";
import { CatalogTextInput } from "../components/catalog-text-input";
import { AssistantMarkdown } from "./assistant-markdown";
import { replayCatalog } from "./catalog";
import { useChatColors } from "./colors";
import { CatalogDateTime } from "./catalog-date-time";
import { catalogDesign } from "./catalog-design";
import {
  CatalogCard,
  CatalogDivider,
  CatalogLabel,
  CatalogList,
  CatalogStack,
  CatalogTable,
  StackLayout,
} from "./catalog-layout";
import type {
  A2UIValidationState,
  Props,
  SchemaName,
} from "./catalog-presenter-types";

const textColor = createContext<string | undefined>(undefined);
const ModalTrigger = createContext<(() => void) | undefined>(undefined);
const { spacing, type, controlHeight } = catalogDesign;

function component<K extends SchemaName>(
  name: K,
  Presenter: (input: Props<K>) => ReactNode,
) {
  return {
    schema: playgroundSchemas[name],
    checkable: playgroundChecks.has(name),
    presenter: function CatalogComponent(input: Props<K>) {
      const buttonTint = useContext(textColor);
      const stack = useContext(StackLayout);
      const weight = Math.max(
        0,
        typeof input.props.weight === "number"
          ? input.props.weight
          : stack?.stretch
            ? 1
            : 0,
      );
      if (buttonTint) {
        if (name === "Text") return <Presenter {...input} />;
        return (
          <RNHostView matchContents>
            <View pointerEvents="none" collapsable={false}>
              <Presenter {...input} />
            </View>
          </RNHostView>
        );
      }
      return (
        <View
          style={{
            minWidth: 0,
            flexShrink: 1,
            flexGrow: stack ? weight : 0,
            flexBasis: stack?.horizontal && weight > 0 ? 0 : undefined,
          }}
        >
          <StackLayout.Provider value={undefined}>
            <Presenter {...input} />
          </StackLayout.Provider>
        </View>
      );
    },
  };
}

function CatalogText({ props }: Props<"Text">) {
  const colors = useChatColors();
  const inheritedColor = useContext(textColor);
  const caption = props.variant === "caption";
  const color = inheritedColor ?? (caption ? colors.muted : colors.text);
  const text = typeof props.text === "string" ? props.text : "";
  const label = (
    <Text textStyle={{ color, fontSize: caption ? type.caption : type.body }}>
      {text}
    </Text>
  );
  if (inheritedColor) return label;
  if (!caption && /(?:\*\*|__|^#{1,6} |^[-*] |^`)/m.test(text)) {
    return (
      <AssistantMarkdown color={color} catalog>
        {text}
      </AssistantMarkdown>
    );
  }
  return (
    <Host matchContents={{ vertical: true }} ignoreSafeArea="all">
      {label}
    </Host>
  );
}

function CatalogImage({ props }: Props<"Image">) {
  const [failedUrl, setFailedUrl] = useState<string>();
  const url = typeof props.url === "string" ? props.url : "";
  if (!/^https:\/\//i.test(url) || url === failedUrl) {
    return props.description ? (
      <CatalogLabel label={String(props.description)} />
    ) : null;
  }
  const heights = {
    icon: 32,
    avatar: 56,
    smallFeature: 96,
    mediumFeature: 152,
    largeFeature: 224,
    header: 128,
  };
  const height = heights[props.variant ?? "mediumFeature"];
  const square = props.variant === "icon" || props.variant === "avatar";
  const mode = {
    contain: "contain",
    cover: "cover",
    fill: "stretch",
    none: "center",
    scaleDown: "center",
  } as const;
  return (
    <Image
      source={{ uri: url }}
      accessibilityLabel={
        typeof props.description === "string" ? props.description : undefined
      }
      accessible={Boolean(props.description)}
      resizeMode={mode[props.fit ?? "fill"]}
      onError={() => setFailedUrl(url)}
      style={{
        width: square ? height : "100%",
        height,
        borderRadius: props.variant === "avatar" ? height / 2 : 12,
      }}
    />
  );
}

function CatalogIcon({ props, accessibility }: Props<"Icon">) {
  const colors = useChatColors();
  const inheritedColor = useContext(textColor);
  const name = typeof props.name === "string" ? props.name : "";
  if (!Object.hasOwn(catalogIcons, name)) return null;
  const [ios, android] = catalogIcons[name as keyof typeof catalogIcons];
  return (
    <SymbolView
      name={{ ios, android, web: android } as SymbolViewProps["name"]}
      size={22}
      tintColor={inheritedColor ?? colors.text}
      accessibilityLabel={accessibility?.label}
    />
  );
}

function CatalogButton({
  props,
  dispatch,
  renderChild,
  validation,
}: Props<"Button">) {
  const colors = useChatColors();
  const { action } = props;
  const openModal = useContext(ModalTrigger);
  const submit = "event" in action && action.event.name === "submit";
  if (!openModal && !submit) return null;
  const variant =
    props.variant === "primary"
      ? "filled"
      : props.variant === "borderless"
        ? "text"
        : "outlined";
  return (
    <Host
      matchContents={{ vertical: true }}
      ignoreSafeArea="all"
      seedColor={colors.accent}
    >
      <Button
        variant={variant}
        disabled={validation?.isValid === false || validation?.isPending}
        onPress={openModal ?? (() => dispatch(action))}
      >
        <textColor.Provider
          value={variant === "filled" ? colors.onAccent : colors.accentText}
        >
          {renderChild(props.child)}
        </textColor.Provider>
      </Button>
    </Host>
  );
}

function CatalogValidation({
  validation,
}: {
  validation?: A2UIValidationState;
}) {
  const message = validation?.results.find(
    (result) => !result.valid && result.message,
  )?.message;
  return <CatalogLabel label={message} validation={validation} />;
}

function CatalogInput({
  label,
  value,
  setValue,
  placeholder,
  variant,
}: {
  label: string;
  value: string;
  setValue?: (value: string) => void;
  placeholder?: string;
  variant?: "shortText" | "longText" | "number" | "obscured";
}) {
  return (
    <View style={styles.field}>
      <CatalogLabel label={label} />
      <CatalogTextInput
        label={label}
        value={value}
        setValue={setValue}
        placeholder={placeholder}
        variant={variant}
        maxLength={240}
      />
    </View>
  );
}

function CatalogTextField({ props, validation }: Props<"TextField">) {
  const { setValue } = props as typeof props & {
    setValue?: (value: string) => void;
  };
  return (
    <View style={styles.field}>
      <CatalogInput
        label={typeof props.label === "string" ? props.label : ""}
        value={typeof props.value === "string" ? props.value : ""}
        placeholder={
          typeof props.placeholder === "string" ? props.placeholder : undefined
        }
        variant={props.variant}
        setValue={setValue}
      />
      <CatalogValidation validation={validation} />
    </View>
  );
}

function CatalogCheckBox({ props, validation }: Props<"CheckBox">) {
  const colors = useChatColors();
  const { setValue } = props as typeof props & {
    setValue?: (value: boolean) => void;
  };
  return (
    <View style={styles.field}>
      <Host
        matchContents={{ vertical: true }}
        ignoreSafeArea="all"
        seedColor={colors.accent}
      >
        <Checkbox
          label={typeof props.label === "string" ? props.label : undefined}
          value={props.value === true}
          disabled={!setValue}
          onValueChange={(value) => setValue?.(value)}
        />
      </Host>
      <CatalogValidation validation={validation} />
    </View>
  );
}

function CatalogChoicePicker({ props, validation }: Props<"ChoicePicker">) {
  const { setValue } = props as typeof props & {
    setValue?: (value: string[]) => void;
  };
  const [filter, setFilter] = useState("");
  const label = typeof props.label === "string" ? props.label : undefined;
  const selection = Array.isArray(props.value)
    ? props.value.filter((value): value is string => typeof value === "string")
    : [];
  const options = props.options
    .map((option) => ({
      value: option.value,
      label: typeof option.label === "string" ? option.label : option.value,
    }))
    .filter((option) =>
      option.label
        .toLocaleLowerCase()
        .includes(filter.trim().toLocaleLowerCase()),
    );
  const multiple = props.variant === "multipleSelection";
  const toggle = (value: string, checked: boolean) =>
    setValue?.(
      multiple
        ? checked
          ? [...new Set([...selection, value])]
          : selection.filter((item) => item !== value)
        : checked
          ? [value]
          : [],
    );
  const chips = props.displayStyle === "chips";
  const colors = useChatColors();
  return (
    <View style={styles.field}>
      <CatalogLabel label={label} />
      {props.filterable && (
        <CatalogInput
          label="Filter options"
          value={filter}
          setValue={setFilter}
        />
      )}
      {chips ? (
        <View style={styles.chips}>
          {options.map((option) => (
            <Host
              key={option.value}
              matchContents
              ignoreSafeArea="all"
              seedColor={colors.accent}
            >
              <Button
                label={option.label}
                variant={
                  selection.includes(option.value) ? "filled" : "outlined"
                }
                disabled={!setValue}
                onPress={() =>
                  toggle(option.value, !selection.includes(option.value))
                }
              />
            </Host>
          ))}
        </View>
      ) : multiple ? (
        <Host
          matchContents={{ vertical: true }}
          ignoreSafeArea="all"
          seedColor={colors.accent}
        >
          <Column spacing={spacing.compact}>
            {options.map((option) => (
              <Checkbox
                key={option.value}
                label={option.label}
                value={selection.includes(option.value)}
                disabled={!setValue}
                onValueChange={(checked) => toggle(option.value, checked)}
              />
            ))}
          </Column>
        </Host>
      ) : (
        <View accessibilityRole="radiogroup" accessibilityLabel={label}>
          {options.map((option) => {
            const checked = selection.includes(option.value);
            return (
              <Pressable
                key={option.value}
                accessibilityRole="radio"
                accessibilityState={{ checked, disabled: !setValue }}
                disabled={!setValue}
                onPress={() => toggle(option.value, true)}
                style={styles.radioRow}
              >
                <View
                  style={[
                    styles.radioIndicator,
                    { borderColor: checked ? colors.accent : colors.muted },
                  ]}
                >
                  {checked && (
                    <View
                      style={[
                        styles.radioDot,
                        { backgroundColor: colors.accent },
                      ]}
                    />
                  )}
                </View>
                <NativeText
                  style={[
                    styles.radioLabel,
                    { color: setValue ? colors.text : colors.muted },
                  ]}
                >
                  {option.label}
                </NativeText>
              </Pressable>
            );
          })}
        </View>
      )}
      <CatalogValidation validation={validation} />
    </View>
  );
}

function CatalogTabs({ props, renderChild, accessibility }: Props<"Tabs">) {
  const colors = useChatColors();
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const [selected, select] = useState<string>();
  const index = Math.max(
    0,
    props.tabs.findIndex((tab) => tab.child === selected),
  );
  const labels = props.tabs.map((tab) =>
    typeof tab.title === "string" ? tab.title : "",
  );
  const label = accessibility?.label ?? "Tabs";
  const segmentWidth = width / labels.length;
  const useSegments =
    labels.length <= 3 &&
    labels.every(
      (title) => Array.from(title).length * 10 * fontScale + 24 <= segmentWidth,
    );

  return (
    <View
      style={styles.field}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      {useSegments ? (
        <SegmentedControl
          accessibilityLabel={label}
          values={labels}
          selectedIndex={index}
          onChange={({ nativeEvent }) =>
            select(props.tabs[nativeEvent.selectedSegmentIndex]?.child)
          }
        />
      ) : (
        <Host
          matchContents={{ vertical: true }}
          ignoreSafeArea="all"
          seedColor={colors.accent}
        >
          <NativeScrollView direction="horizontal" showsIndicators={false}>
            <Row alignment="center" spacing={spacing.inline}>
              {props.tabs.map((tab, tabIndex) => {
                const active = tabIndex === index;
                const title = labels[tabIndex];
                return (
                  <Button
                    key={tab.child}
                    label={title}
                    modifiers={
                      active
                        ? Platform.select({
                            ios: [accessibilityAddTraits(["isSelected"])],
                            android: [
                              semantics({
                                contentDescription: `${title}, selected`,
                              }),
                            ],
                          })
                        : undefined
                    }
                    variant={active ? "filled" : "outlined"}
                    onPress={() => select(tab.child)}
                  />
                );
              })}
            </Row>
          </NativeScrollView>
        </Host>
      )}
      {renderChild(props.tabs[index].child)}
    </View>
  );
}

function CatalogModal({ props, renderChild, accessibility }: Props<"Modal">) {
  const colors = useChatColors();
  const [presented, setPresented] = useState(false);
  const open = () => setPresented(true);
  const close = () => setPresented(false);
  return (
    <>
      <ModalTrigger.Provider value={open}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={accessibility?.label ?? "Open details"}
          onPress={open}
        >
          {renderChild(props.trigger)}
        </Pressable>
      </ModalTrigger.Provider>
      <BottomSheet
        isPresented={presented}
        onDismiss={close}
        snapPoints={["half", "full"]}
        contentPadding={spacing.inset}
        containerColor={colors.surface}
      >
        <RNHostView>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.sheet}
          >
            {renderChild(props.content)}
            <Host matchContents ignoreSafeArea="all" seedColor={colors.accent}>
              <Button label="Close" variant="outlined" onPress={close} />
            </Host>
          </ScrollView>
        </RNHostView>
      </BottomSheet>
    </>
  );
}

function CatalogSlider({ props, validation }: Props<"Slider">) {
  const colors = useChatColors();
  const { setValue } = props as typeof props & {
    setValue?: (value: number) => void;
  };
  const min = props.min ?? 0;
  const span = props.max - min;
  const label = typeof props.label === "string" ? props.label : undefined;
  const value = typeof props.value === "number" ? props.value : min;
  return (
    <View style={styles.field}>
      <CatalogLabel label={label} />
      {span > 0 && (
        <Host
          matchContents={{ vertical: true }}
          ignoreSafeArea="all"
          seedColor={colors.accent}
        >
          <Slider
            value={Math.min(props.max, Math.max(min, value))}
            min={min}
            max={props.max}
            step={props.steps ? span / props.steps : undefined}
            disabled={!setValue}
            onValueChange={(next) => setValue?.(next)}
          />
        </Host>
      )}
      <CatalogValidation validation={validation} />
    </View>
  );
}

function CatalogDate({ props, validation }: Props<"DateTimeInput">) {
  const { setValue } = props as typeof props & {
    setValue?: (value: string) => void;
  };
  const label = typeof props.label === "string" ? props.label : "Date and time";
  const value = typeof props.value === "string" ? props.value : "";
  return (
    <View style={styles.field}>
      {Platform.OS === "web" ? (
        <CatalogInput
          label={label}
          value={value}
          setValue={setValue}
          placeholder="ISO date or time"
        />
      ) : (
        <>
          <CatalogLabel label={label} />
          <CatalogDateTime
            value={value}
            setValue={setValue}
            enableDate={props.enableDate === true}
            enableTime={props.enableTime === true}
            min={typeof props.min === "string" ? props.min : undefined}
            max={typeof props.max === "string" ? props.max : undefined}
          />
        </>
      )}
      <CatalogValidation validation={validation} />
    </View>
  );
}

export const playgroundCatalog = defineA2UICatalog({
  id: PLAYGROUND_CATALOG_ID,
  components: {
    Row: component("Row", (input) => <CatalogStack {...input} horizontal />),
    Column: component("Column", CatalogStack),
    List: component("List", CatalogList),
    Card: component("Card", CatalogCard),
    Divider: component("Divider", CatalogDivider),
    Text: component("Text", CatalogText),
    Image: component("Image", CatalogImage),
    Icon: component("Icon", CatalogIcon),
    Button: component("Button", CatalogButton),
    TextField: component("TextField", CatalogTextField),
    CheckBox: component("CheckBox", CatalogCheckBox),
    ChoicePicker: component("ChoicePicker", CatalogChoicePicker),
    Tabs: component("Tabs", CatalogTabs),
    Modal: component("Modal", CatalogModal),
    Slider: component("Slider", CatalogSlider),
    DateTimeInput: component("DateTimeInput", CatalogDate),
    Table: component("Table", CatalogTable),
    PlaceMap: replayCatalog.components.PlaceMap,
  },
});

const styles = StyleSheet.create({
  field: { gap: spacing.compact },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.inline },
  radioRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: controlHeight,
    gap: spacing.stack,
  },
  radioIndicator: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  radioDot: { width: 8, height: 8, borderRadius: 4 },
  radioLabel: { flexShrink: 1, fontSize: type.body },
  sheet: { gap: spacing.inset },
});
