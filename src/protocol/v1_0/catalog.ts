import type { ResolvedProps } from "../../catalog/resolvePropTypes.js";
import type { ReactNode } from "react";
import type { z } from "zod";
import { validateA2UIComponentDefinition } from "../../catalog/defineComponent.js";
import type {
  A2UIBindingScope,
  A2UIChildRenderer,
  A2UIExtensionMetadata,
  A2UIAccessibility,
  A2UIValidationState,
} from "../../catalog/types.js";
import type { ChildList } from "../v0_9/commonSchemas.js";
import type { Action } from "./actions.js";
import type { DataBindingSchema } from "./bindings.js";
import {
  validateFunctionDefinition,
  type FunctionCall,
  type FunctionDefinition,
} from "./functions.js";
import type { ComponentPlacement } from "./validatePlacement.js";

export type A2UIResolvedProps<Props extends object> = ResolvedProps<
  Props,
  {
    binding: z.output<typeof DataBindingSchema>;
    call: FunctionCall;
    action: Action;
    children: ChildList;
  }
>;

export interface A2UIPresenterProps<Props extends object> {
  readonly props: Readonly<Props>;
  readonly surfaceId: string;
  readonly componentId: string;
  readonly scope: A2UIBindingScope;
  readonly renderChild: A2UIChildRenderer;
  readonly dispatch: (action: Action, metadata?: A2UIExtensionMetadata) => void;
  readonly validation?: A2UIValidationState;
  readonly accessibility?: A2UIAccessibility;
}

export type A2UIPresenter<Props extends object> = (
  props: A2UIPresenterProps<Props>,
) => ReactNode;
export type A2UIComponentSchemas = Readonly<Record<string, z.AnyZodObject>>;
export interface A2UIComponentDefinition<
  Schema extends z.AnyZodObject = z.AnyZodObject,
> extends ComponentPlacement {
  readonly schema: Schema;
  readonly presenter: A2UIPresenter<A2UIResolvedProps<z.output<Schema>>>;
  readonly description?: string;
  readonly checkable?: boolean;
}
export type A2UIComponentDefinitions<
  Schemas extends A2UIComponentSchemas = A2UIComponentSchemas,
> = {
  readonly [Name in keyof Schemas]: A2UIComponentDefinition<Schemas[Name]>;
};
export interface A2UIFunctionReturnMap {
  readonly string: string;
  readonly number: number;
  readonly boolean: boolean;
  readonly object: Readonly<Record<string, unknown>>;
  readonly array: readonly unknown[];
  readonly validationResult: {
    readonly valid: boolean;
    readonly code?: string;
    readonly message?: string;
    readonly severity?: "error" | "warning" | "info";
  };
  readonly any: unknown;
  readonly void: ReturnType<() => void>;
}
export type A2UIFunctionReturnKind = keyof A2UIFunctionReturnMap;
export interface A2UIFunctionDefinition<
  Args extends z.AnyZodObject = z.AnyZodObject,
  Kind extends A2UIFunctionReturnKind = A2UIFunctionReturnKind,
> extends Omit<FunctionDefinition, "args" | "execute" | "returnType"> {
  readonly args: Args;
  readonly returnType: Kind;
  readonly execute?: (
    args: z.output<Args>,
  ) => A2UIFunctionReturnMap[Kind] | Promise<A2UIFunctionReturnMap[Kind]>;
}
export interface A2UICatalogDefinition<
  Schemas extends A2UIComponentSchemas = A2UIComponentSchemas,
  Functions extends readonly FunctionDefinition[] =
    readonly FunctionDefinition[],
> {
  readonly id: string;
  readonly instructions?: string;
  readonly components: A2UIComponentDefinitions<Schemas>;
  readonly functions?: Functions;
}
export interface A2UICatalog<
  Schemas extends A2UIComponentSchemas = A2UIComponentSchemas,
  Functions extends readonly FunctionDefinition[] =
    readonly FunctionDefinition[],
> extends A2UICatalogDefinition<Schemas, Functions> {
  readonly protocolVersion: "1.0";
  readonly functions: Readonly<Functions>;
}

const identifier = /^[\p{XID_Start}_]\p{XID_Continue}*$/u;

export function defineA2UIComponent<const Schema extends z.AnyZodObject>(
  definition: A2UIComponentDefinition<Schema>,
): A2UIComponentDefinition<Schema> {
  validateA2UIComponentDefinition(definition);
  for (const rule of [definition.allowedParents, definition.allowedChildren]) {
    if (
      rule !== undefined &&
      (!Array.isArray(rule) ||
        new Set(rule).size !== rule.length ||
        rule.some(
          (name: unknown) => typeof name !== "string" || !identifier.test(name),
        ))
    )
      throw new TypeError("Invalid A2UI component placement rule");
  }
  return Object.freeze({
    ...definition,
    ...(definition.allowedParents === undefined
      ? {}
      : { allowedParents: Object.freeze([...definition.allowedParents]) }),
    ...(definition.allowedChildren === undefined
      ? {}
      : { allowedChildren: Object.freeze([...definition.allowedChildren]) }),
  });
}

export function defineA2UIFunction<
  const Args extends z.AnyZodObject,
  const Kind extends A2UIFunctionReturnKind,
>(
  definition: A2UIFunctionDefinition<Args, Kind>,
): A2UIFunctionDefinition<Args, Kind> {
  validateFunctionDefinition(definition);
  return Object.freeze({ ...definition });
}

export function defineA2UICatalog<
  const Schemas extends A2UIComponentSchemas,
  const Functions extends readonly FunctionDefinition[] = readonly [],
>(
  definition: A2UICatalogDefinition<Schemas, Functions>,
): A2UICatalog<Schemas, Functions> {
  if (typeof definition.id !== "string" || !definition.id.trim())
    throw new TypeError("A2UI catalog id must not be empty");
  if (!Object.keys(definition.components).length)
    throw new TypeError("A2UI catalog must define at least one component");
  const componentNames = Object.keys(definition.components) as (keyof Schemas &
    string)[];
  const components = Object.fromEntries(
    componentNames.map((name) => {
      if (!identifier.test(name) || name === "Surface")
        throw new TypeError("Invalid A2UI component name");
      return [name, defineA2UIComponent(definition.components[name])];
    }),
  ) as A2UIComponentDefinitions<Schemas>;
  const names = new Set<string>();
  const functions = (definition.functions ?? []).map((fn) => {
    validateFunctionDefinition(fn);
    if (names.has(fn.name))
      throw new TypeError("Duplicate A2UI catalog function");
    names.add(fn.name);
    return Object.freeze({ ...fn });
  });
  return Object.freeze({
    id: definition.id,
    protocolVersion: "1.0",
    ...(definition.instructions === undefined
      ? {}
      : { instructions: definition.instructions }),
    components: Object.freeze(components),
    functions: Object.freeze(functions) as unknown as Readonly<Functions>,
  });
}
