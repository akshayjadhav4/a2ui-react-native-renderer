import { z } from "zod";
import { markA2UISchema } from "../../../../lib/module/protocol/schemaMarker.js";
import { ActionSchema } from "../../../../lib/module/protocol/v1_0/actions.js";
import {
  CallSchema,
  DataBindingSchema,
  DynamicNumberSchema,
  DynamicStringSchema,
} from "../../../../lib/module/protocol/v1_0/bindings.js";
import { ComponentIdSchema } from "../../../../lib/module/protocol/v0_9/commonSchemas.js";
import { replaySchemas } from "../replay/contract.mjs";
import { catalogIcons } from "./catalog-icons.mjs";

export const PLAYGROUND_CATALOG_ID = "urn:example:a2ui:playground";

const weight = z.number().optional();
const align = z.enum(["start", "center", "end", "stretch"]).optional();
const stack = replaySchemas.Column.extend({
  weight,
  align,
  justify: z
    .enum([
      "start",
      "center",
      "end",
      "spaceBetween",
      "spaceAround",
      "spaceEvenly",
      "stretch",
    ])
    .optional(),
});
const dynamicBoolean = markA2UISchema(
  z
    .union([z.boolean(), DataBindingSchema, CallSchema])
    .describe("A2UI:DynamicBoolean"),
  "DynamicBoolean",
  "1.0",
);
const dynamicStringList = markA2UISchema(
  z
    .union([z.array(z.string()), DataBindingSchema, CallSchema])
    .describe("A2UI:DynamicStringList"),
  "DynamicStringList",
  "1.0",
);
const icons =
  /** @type {[keyof typeof catalogIcons, ...(keyof typeof catalogIcons)[]]} */ (
    Object.keys(catalogIcons)
  );

export const playgroundSchemas = {
  Row: stack,
  Column: stack,
  List: replaySchemas.Column.extend({
    direction: z.enum(["vertical", "horizontal"]).optional(),
    align,
    weight,
  }),
  Card: z.object({ child: ComponentIdSchema, weight }).strict(),
  Divider: z
    .object({ axis: z.enum(["horizontal", "vertical"]).optional(), weight })
    .strict(),
  Text: z
    .object({
      text: DynamicStringSchema,
      variant: z.enum(["body", "caption"]).optional(),
      weight,
    })
    .strict(),
  Image: z
    .object({
      url: DynamicStringSchema,
      description: DynamicStringSchema.optional(),
      fit: z.enum(["contain", "cover", "fill", "none", "scaleDown"]).optional(),
      variant: z
        .enum([
          "icon",
          "avatar",
          "smallFeature",
          "mediumFeature",
          "largeFeature",
          "header",
        ])
        .optional(),
      weight,
    })
    .strict(),
  Icon: z
    .object({
      name: z
        .union([
          z.enum(icons),
          markA2UISchema(
            DataBindingSchema.describe("Data binding"),
            "DataBinding",
            "1.0",
          ),
        ])
        .describe("A2UI:DynamicString"),
      weight,
    })
    .strict(),
  Button: z
    .object({
      child: ComponentIdSchema,
      action: ActionSchema,
      variant: z.enum(["default", "primary", "borderless"]).optional(),
      weight,
    })
    .strict(),
  TextField: z
    .object({
      label: DynamicStringSchema,
      value: DynamicStringSchema,
      placeholder: DynamicStringSchema.optional(),
      variant: z
        .enum(["shortText", "longText", "number", "obscured"])
        .optional(),
      weight,
    })
    .strict(),
  CheckBox: z
    .object({ label: DynamicStringSchema, value: dynamicBoolean, weight })
    .strict(),
  ChoicePicker: z
    .object({
      label: DynamicStringSchema.optional(),
      variant: z.enum(["multipleSelection", "mutuallyExclusive"]).optional(),
      options: z.array(
        z.object({ label: DynamicStringSchema, value: z.string() }).strict(),
      ),
      value: dynamicStringList,
      displayStyle: z.enum(["checkbox", "chips"]).optional(),
      filterable: z.boolean().optional(),
      weight,
    })
    .strict(),
  Tabs: z
    .object({
      tabs: z
        .array(
          z
            .object({ title: DynamicStringSchema, child: ComponentIdSchema })
            .strict(),
        )
        .min(1),
      weight,
    })
    .strict(),
  Modal: z
    .object({ trigger: ComponentIdSchema, content: ComponentIdSchema, weight })
    .strict(),
  Slider: z
    .object({
      label: DynamicStringSchema.optional(),
      min: z.number().optional(),
      max: z.number(),
      value: DynamicNumberSchema,
      steps: z.number().int().min(1).optional(),
      weight,
    })
    .strict(),
  DateTimeInput: z
    .object({
      value: DynamicStringSchema,
      enableDate: z.boolean().optional(),
      enableTime: z.boolean().optional(),
      min: DynamicStringSchema.optional(),
      max: DynamicStringSchema.optional(),
      label: DynamicStringSchema.optional(),
      weight,
    })
    .strict(),
  Table: z
    .object({
      title: DynamicStringSchema.optional(),
      columns: z.array(DynamicStringSchema).min(1),
      rows: z.array(z.array(DynamicStringSchema)),
      weight,
    })
    .strict(),
  PlaceMap: replaySchemas.PlaceMap,
};

// These are the non-media Basic components currently advertised to Gemini.
export const basicComponentDescriptions = {
  Row: "Arranges children horizontally. Justify controls the horizontal axis and align controls the vertical axis.",
  Column:
    "Stacks children vertically. Justify controls the vertical axis and align controls the horizontal axis.",
  List: "Displays a sequence of child components. Children can be listed explicitly or repeated from a data model array.",
  Card: "Groups related content inside a bordered surface. Takes one child, which may be a layout container.",
  Divider: "Separates content with a subtle horizontal or vertical line.",
  Text: "Displays body text or a muted caption. Simple Markdown provides headings, emphasis, and lists.",
  Icon: "Displays a named symbol from the app's supported icon set.",
  Button:
    "Displays an interactive action with a child label. The playground handles a submit event with explicitly bound context values.",
  TextField:
    "Edits a string value. Supports single-line, multiline, numeric keyboard, and obscured entry.",
  CheckBox: "Toggles a bound boolean value with a visible label.",
  ChoicePicker:
    "Selects one or more option IDs. Supports visible choices, wrapping chips, and optional filtering.",
  Tabs: "Shows one child panel at a time. Each panel has a title the user can select.",
  Modal:
    "Opens a separate panel when the user taps its trigger child. The content child is visible while the panel is open.",
  Slider:
    "Edits a number within a minimum and maximum, with optional discrete steps.",
  DateTimeInput:
    "Edits an ISO date, time, or both. Enable the date and time controls needed for the value.",
};

export const playgroundChecks = new Set([
  "Button",
  "TextField",
  "CheckBox",
  "ChoicePicker",
  "Slider",
  "DateTimeInput",
]);
