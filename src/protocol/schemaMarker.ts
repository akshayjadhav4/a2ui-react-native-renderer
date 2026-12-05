import type { z } from "zod/v4";

export type A2UISchemaMarker =
  | "Action"
  | "ChildList"
  | "ComponentId"
  | "DataBinding"
  | "DynamicBoolean"
  | "DynamicNumber"
  | "DynamicString"
  | "DynamicStringList"
  | "DynamicValue"
  | "FunctionCall";

const markerKey = Symbol("a2ui.schema.marker");

interface MarkerStamp {
  readonly name: A2UISchemaMarker;
  readonly protocol: "0.9" | "1.0";
  readonly baseline: Readonly<Record<string, unknown>>;
}

export function markA2UISchema<Schema extends z.ZodType>(
  schema: Schema,
  marker: A2UISchemaMarker,
  protocol: MarkerStamp["protocol"] = "0.9",
): Schema {
  const definition = schema._zod.def as typeof schema._zod.def &
    Record<string, unknown>;
  const baseline = Object.fromEntries(
    Object.entries(definition).filter(([key]) => key !== "description"),
  );
  Object.defineProperty(schema._zod.def, markerKey, {
    value: { name: marker, protocol, baseline } satisfies MarkerStamp,
    enumerable: true,
  });
  return schema;
}

export function getA2UISchemaMarker(
  schema: z.ZodType,
): MarkerStamp | undefined {
  return (
    schema._zod.def as typeof schema._zod.def & {
      readonly [markerKey]?: MarkerStamp;
    }
  )[markerKey];
}

export function isA2UISchemaMarkerUnchanged(schema: z.ZodType): boolean {
  const stamp = getA2UISchemaMarker(schema);
  if (stamp === undefined) return true;
  const definition = schema._zod.def as typeof schema._zod.def &
    Record<string, unknown>;
  const keys = Object.keys(definition).filter((key) => key !== "description");
  return (
    keys.length === Object.keys(stamp.baseline).length &&
    keys.every((key) =>
      sameDefinitionValue(key, definition[key], stamp.baseline[key]),
    )
  );
}

function sameDefinitionValue(
  key: string,
  current: unknown,
  baseline: unknown,
): boolean {
  if (key !== "shape" || !isRecord(current) || !isRecord(baseline))
    return current === baseline;
  // Zod 4's lazy shape getter can return a new container with the same schemas.
  const names = Object.keys(current);
  return (
    names.length === Object.keys(baseline).length &&
    names.every(
      (name) =>
        Object.hasOwn(baseline, name) && current[name] === baseline[name],
    )
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
