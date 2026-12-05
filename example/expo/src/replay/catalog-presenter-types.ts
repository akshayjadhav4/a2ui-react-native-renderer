import type {
  A2UIPresenterProps,
  A2UIResolvedProps,
} from "a2ui-react-native-renderer";
import type { z } from "zod";
import type { playgroundSchemas } from "../agent/playground-catalog.mjs";

export type SchemaName = Exclude<keyof typeof playgroundSchemas, "PlaceMap">;
export type Props<K extends SchemaName> = A2UIPresenterProps<
  A2UIResolvedProps<z.output<(typeof playgroundSchemas)[K]>>
>;
export type A2UIValidationState = NonNullable<Props<"Button">["validation"]>;
