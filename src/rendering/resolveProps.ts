import type { z } from "zod";

import type { A2UIResolvedChild } from "../catalog/types.js";
import {
  resolveBindingPath,
  resolveStructuralChildren,
} from "../protocol/v0_9/bindings.js";
import {
  inspectA2UISchemaBehavior,
  type A2UISchemaBehavior,
} from "../protocol/v0_9/behavior.js";

export interface A2UIDataWrite {
  readonly path: string;
  readonly value: unknown;
  readonly bindingPath: string;
  readonly propertyPath: readonly (string | number)[];
  readonly behavior: Extract<A2UISchemaBehavior, { type: "DYNAMIC" }>;
}

export type A2UIDataSetter = (write: A2UIDataWrite) => void;
export type A2UISetterFactory = (
  binding: Omit<A2UIDataWrite, "value">,
) => (value: unknown) => void;

export interface A2UIPropBindingRules {
  readonly readBindingPath: (value: unknown) => string | undefined;
  readonly resolveDynamicValue: (
    value: unknown,
    behavior: Extract<A2UISchemaBehavior, { type: "DYNAMIC" }>,
    dataModel: unknown,
    scopePath: string,
  ) => unknown;
}

export function resolvePresenterProps(
  schema: z.AnyZodObject,
  rawProps: Readonly<Record<string, unknown>>,
  dataModel: unknown,
  scopePath: string,
  setData: A2UIDataSetter,
  bindings: A2UIPropBindingRules,
  setterFactory?: A2UISetterFactory,
): Readonly<Record<string, unknown>> {
  const behavior = inspectA2UISchemaBehavior(schema);
  if (behavior.type !== "OBJECT") {
    return Object.freeze({ ...rawProps });
  }

  return Object.freeze(
    resolveObject(
      rawProps,
      behavior,
      dataModel,
      scopePath,
      setterFactory ??
        ((binding) => (value) => {
          setData({ ...binding, value });
        }),
      bindings,
      [],
    ),
  );
}

function resolveValue(
  value: unknown,
  behavior: A2UISchemaBehavior,
  dataModel: unknown,
  scopePath: string,
  createSetter: A2UISetterFactory,
  bindings: A2UIPropBindingRules,
  propertyPath: readonly (string | number)[],
): unknown {
  switch (behavior.type) {
    case "DYNAMIC":
      return bindings.resolveDynamicValue(
        value,
        behavior,
        dataModel,
        scopePath,
      );
    case "STRUCTURAL":
      return resolveChildren(value, dataModel, scopePath);
    case "ARRAY":
      return Array.isArray(value)
        ? Object.freeze(
            value.map((item, index) =>
              resolveValue(
                item,
                behavior.element,
                dataModel,
                scopePath,
                createSetter,
                bindings,
                [...propertyPath, index],
              ),
            ),
          )
        : value;
    case "OBJECT":
      return isRecord(value)
        ? Object.freeze(
            resolveObject(
              value,
              behavior,
              dataModel,
              scopePath,
              createSetter,
              bindings,
              propertyPath,
            ),
          )
        : value;
    case "ACTION":
    case "COMPONENT_ID":
    case "CHECKABLE":
    case "STATIC":
      return value;
  }
}

function resolveObject(
  value: Readonly<Record<string, unknown>>,
  behavior: Extract<A2UISchemaBehavior, { type: "OBJECT" }>,
  dataModel: unknown,
  scopePath: string,
  createSetter: A2UISetterFactory,
  bindings: A2UIPropBindingRules,
  propertyPath: readonly (string | number)[],
): Record<string, unknown> {
  const result: Record<string, unknown> = {};

  for (const [key, rawValue] of Object.entries(value)) {
    const resolved = resolveValue(
      rawValue,
      behavior.shape[key] ?? { type: "STATIC" },
      dataModel,
      scopePath,
      createSetter,
      bindings,
      [...propertyPath, key],
    );
    Object.defineProperty(result, key, {
      value: resolved,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }

  for (const [key, childBehavior] of Object.entries(behavior.shape)) {
    if (childBehavior.type !== "DYNAMIC") continue;
    const rawValue = value[key];
    const bindingPath = bindings.readBindingPath(rawValue);
    if (bindingPath === undefined) continue;

    const setterName = `set${key.charAt(0).toUpperCase()}${key.slice(1)}`;
    result[setterName] = createSetter({
      path: resolveBindingPath(scopePath, bindingPath),
      bindingPath,
      propertyPath: [...propertyPath, key],
      behavior: childBehavior,
    });
  }

  return result;
}

function resolveChildren(
  value: unknown,
  dataModel: unknown,
  scopePath: string,
): readonly A2UIResolvedChild[] {
  if (Array.isArray(value)) {
    return Object.freeze(
      value
        .filter(
          (componentId): componentId is string =>
            typeof componentId === "string",
        )
        .map((componentId) =>
          Object.freeze({ id: componentId, basePath: scopePath }),
        ),
    );
  }

  if (isStructuralBinding(value)) {
    return resolveStructuralChildren(
      dataModel,
      scopePath,
      value.componentId,
      value.path,
    );
  }

  return Object.freeze([]);
}

function isStructuralBinding(
  value: unknown,
): value is Readonly<{ componentId: string; path: string }> {
  return (
    isRecord(value) &&
    typeof value.componentId === "string" &&
    typeof value.path === "string"
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
