import type { z } from "zod";
import type { A2UIFunctionDefinition } from "../../catalog/types.js";
import {
  resolvePresenterProps as resolveProps,
  type A2UIDataSetter,
  type A2UIPropBindingRules,
  type A2UISetterFactory,
} from "../../rendering/resolveProps.js";
import {
  isDataBinding,
  readDataPointer,
  resolveBindingPath,
} from "./bindings.js";
import { matchesA2UIDynamicKind } from "./behavior.js";
import {
  A2UIFunctionInvocationError,
  evaluateA2UIFunction,
} from "./functions.js";

export function readLegacyBindingPath(value: unknown): string | undefined {
  return isDataBinding(value) ? value.path : undefined;
}

export function resolvePresenterProps(
  schema: z.AnyZodObject,
  rawProps: Readonly<Record<string, unknown>>,
  dataModel: unknown,
  scopePath: string,
  setData: A2UIDataSetter,
  functions: readonly A2UIFunctionDefinition[],
  setterFactory?: A2UISetterFactory,
): Readonly<Record<string, unknown>> {
  return resolveProps(
    schema,
    rawProps,
    dataModel,
    scopePath,
    setData,
    createBindingRules(functions),
    setterFactory,
  );
}

export function createBindingRules(
  functions: readonly A2UIFunctionDefinition[],
): A2UIPropBindingRules {
  return {
    readBindingPath: readLegacyBindingPath,
    resolveDynamicValue(value, behavior, model, path) {
      return resolveLegacyValue(value, behavior, model, path, functions);
    },
  };
}

function resolveLegacyValue(
  value: unknown,
  behavior: Parameters<A2UIPropBindingRules["resolveDynamicValue"]>[1],
  dataModel: unknown,
  scopePath: string,
  functions: readonly A2UIFunctionDefinition[],
): unknown {
  if (isDataBinding(value)) {
    const resolved = readDataPointer(
      dataModel,
      resolveBindingPath(scopePath, value.path),
    );
    if (resolved !== undefined && !matchesA2UIDynamicKind(resolved, behavior)) {
      throw new TypeError(`A2UI bound value has invalid ${behavior.kind} type`);
    }
    return resolved;
  }

  if (isFunctionCall(value)) {
    const resolved = evaluateA2UIFunction({
      call: value,
      functions,
      dataModel,
      scopePath,
    });
    if (!matchesA2UIDynamicKind(resolved, behavior)) {
      throw new A2UIFunctionInvocationError(
        value.call,
        `A2UI function "${value.call}" produced an invalid ${behavior.kind} value`,
      );
    }
    return resolved;
  }

  return value;
}

function isFunctionCall(value: unknown): value is Readonly<{ call: string }> {
  return isRecord(value) && typeof value.call === "string";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
