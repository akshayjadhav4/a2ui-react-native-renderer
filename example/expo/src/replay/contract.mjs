import {
  A2UIActionSchema,
  A2UIDynamicStringSchema,
  A2UIDynamicValueSchema,
} from "a2ui-react-native-renderer";
import { z } from "zod";
import { ActionSchema } from "../../../../lib/module/protocol/v1_0/actions.js";
import { ChildListSchema as childListSchema } from "../../../../lib/module/protocol/v0_9/commonSchemas.js";
import {
  DynamicStringSchema as dynamicStringSchema,
  DynamicValueSchema,
} from "../../../../lib/module/protocol/v1_0/bindings.js";

// Structural child lists have the same wire shape in 0.9 and 1.0.
const ChildListSchema =
  /** @type {typeof import("../../../../lib/typescript/protocol/v0_9/commonSchemas.js").ChildListSchema} */ (
    childListSchema
  );
const DynamicStringSchema =
  /** @type {typeof import("../../../../lib/typescript/protocol/v1_0/bindings.js").DynamicStringSchema} */ (
    dynamicStringSchema
  );

export const PLACE_CATALOG_ID = "urn:example:a2ui:places";
export const REPLAY_CATALOG_ID = "urn:example:a2ui:replay";

export const placeSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

export const replaySchemas = {
  Column: z.object({ children: ChildListSchema }).strict(),
  PlaceList: z.object({ children: ChildListSchema }).strict(),
  Preference: z.object({ value: DynamicStringSchema }).strict(),
  PlaceMap: z
    .object({
      places: DynamicValueSchema,
      selectedPlaceId: DynamicStringSchema,
    })
    .strict(),
  Card: z
    .object({
      name: DynamicStringSchema,
      details: DynamicStringSchema,
      description: DynamicStringSchema,
      price: DynamicStringSchema,
      action: ActionSchema.optional(),
      focusAction: ActionSchema.optional(),
      placeId: DynamicStringSchema.optional(),
      selectedPlaceId: DynamicStringSchema.optional(),
    })
    .strict(),
};

export const legacyReplaySchemas = {
  Column: replaySchemas.Column,
  PlaceList: replaySchemas.PlaceList,
  Preference: z.object({ value: A2UIDynamicStringSchema }).strict(),
  PlaceMap: z
    .object({
      places: A2UIDynamicValueSchema,
      selectedPlaceId: A2UIDynamicStringSchema,
    })
    .strict(),
  Card: replaySchemas.Card.extend({
    name: A2UIDynamicStringSchema,
    details: A2UIDynamicStringSchema,
    description: A2UIDynamicStringSchema,
    price: A2UIDynamicStringSchema,
    action: A2UIActionSchema.optional(),
    focusAction: A2UIActionSchema.optional(),
    placeId: A2UIDynamicStringSchema.optional(),
    selectedPlaceId: A2UIDynamicStringSchema.optional(),
  }),
};
export const replayTheme = z.object({ cardAccent: z.string() }).strict();
