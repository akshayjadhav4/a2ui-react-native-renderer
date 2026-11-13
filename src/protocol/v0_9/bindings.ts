export * from "../dataPointer.js";

export interface A2UIDataBinding {
  readonly path: string;
}

export function isDataBinding(value: unknown): value is A2UIDataBinding {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    "path" in value &&
    typeof value.path === "string" &&
    Object.keys(value).length === 1
  );
}
