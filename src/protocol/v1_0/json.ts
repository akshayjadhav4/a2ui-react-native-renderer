export function cloneJson(value: unknown, omitMissing = false): unknown {
  return cloneValue(value, omitMissing, new Set<object>());
}

function cloneValue(
  value: unknown,
  omitMissing: boolean,
  ancestors: Set<object>,
): unknown {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  )
    return value;
  if (typeof value !== "object" || ancestors.has(value)) {
    throw new TypeError("Invalid JSON value");
  }
  ancestors.add(value);
  try {
    if (Array.isArray(value))
      return Object.freeze(
        Array.from(value, (item) =>
          omitMissing && item === undefined
            ? null
            : cloneValue(item, omitMissing, ancestors),
        ),
      );
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null)
      throw new TypeError("Invalid JSON object");
    return Object.freeze(
      Object.fromEntries(
        Object.entries(value)
          .filter(([, nested]) => !omitMissing || nested !== undefined)
          .map(([key, nested]) => [
            key,
            cloneValue(nested, omitMissing, ancestors),
          ]),
      ),
    );
  } finally {
    ancestors.delete(value);
  }
}
export function isJsonObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
