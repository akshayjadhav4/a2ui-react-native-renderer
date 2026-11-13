import type { ReactNode } from "react";
import type { z } from "zod";

import type {
  A2UIAction,
  A2UIChildList,
  A2UIDataBindingValue,
  A2UIFunctionCallValue,
} from "../protocol/v0_9/schemas.js";

export interface A2UIBindingScope {
  readonly path: string;
  readonly value: unknown;
}

export interface A2UIResolvedChild {
  readonly id: string;
  readonly basePath: string;
}

type A2UIDynamicWireValue = A2UIDataBindingValue | A2UIFunctionCallValue;

type A2UIResolvedProp<Value> = [NonNullable<Value>] extends [A2UIAction]
  ? Value
  : [NonNullable<Value>] extends [A2UIChildList]
    ? readonly A2UIResolvedChild[] | Extract<Value, undefined>
    : A2UIDataBindingValue extends NonNullable<Value>
      ? A2UIResolvedLiteral<Exclude<Value, A2UIDynamicWireValue>> | undefined
      : A2UIResolvedLiteral<Value>;

type A2UIResolvedLiteral<Value> = Value extends readonly (infer Item)[]
  ? readonly A2UIResolvedProp<Item>[]
  : Value extends object
    ? A2UIResolvedProps<Value>
    : Value;

type A2UIBindingSetters<Props extends object> = {
  readonly [
    Key in keyof Props as A2UIDataBindingValue extends NonNullable<Props[Key]>
      ? `set${Capitalize<string & Key>}`
      : never
  ]?: (value: Exclude<Props[Key], A2UIDynamicWireValue | undefined>) => void;
};

export type A2UIResolvedProps<Props extends object> = {
  readonly [Key in keyof Props]: A2UIResolvedProp<Props[Key]>;
} & A2UIBindingSetters<Props>;

export type A2UIChildRenderer = (
  componentId: string,
  scopePath?: string,
) => ReactNode;

export type A2UIComponentAction = A2UIAction;

export interface A2UIExtensionMetadata {
  readonly extensions?: Readonly<Record<string, unknown>>;
}

export interface A2UICheckResult {
  readonly valid: boolean;
  readonly code?: string;
  readonly message?: string;
  readonly severity?: "error" | "warning" | "info";
}

export interface A2UIValidationState {
  readonly isValid: boolean;
  readonly isPending?: boolean;
  readonly results: readonly A2UICheckResult[];
}

export interface A2UIAccessibility {
  readonly label?: string;
  readonly description?: string;
  readonly live: "off" | "polite" | "assertive";
  readonly hidden: boolean;
}

export type A2UIReadonlyTheme<Value> = Value extends object
  ? { readonly [Key in keyof Value]: A2UIReadonlyTheme<Value[Key]> }
  : Value;

type CatalogTheme<Schema extends z.AnyZodObject | undefined> =
  Schema extends z.AnyZodObject ? z.output<Schema> : Record<string, unknown>;

export interface A2UIPresenterProps<
  Props extends object,
  Theme extends object = Record<string, unknown>,
> {
  readonly theme?: A2UIReadonlyTheme<Theme>;
  readonly props: Readonly<Props>;
  readonly surfaceId: string;
  readonly componentId: string;
  readonly scope: A2UIBindingScope;
  readonly renderChild: A2UIChildRenderer;
  readonly dispatch: (
    action: A2UIComponentAction,
    metadata?: A2UIExtensionMetadata,
  ) => void;
  readonly validation?: A2UIValidationState;
  readonly accessibility?: A2UIAccessibility;
}

export type A2UIPresenter<
  Props extends object,
  Theme extends object = Record<string, unknown>,
> = (props: A2UIPresenterProps<Props, Theme>) => ReactNode;

export interface A2UIComponentDefinition<
  Schema extends z.AnyZodObject = z.AnyZodObject,
  Theme extends object = Record<string, unknown>,
> {
  readonly schema: Schema;
  readonly presenter: A2UIPresenter<A2UIResolvedProps<z.output<Schema>>, Theme>;
  readonly description?: string;
}

export type A2UIFunctionReturnKind =
  "string" | "number" | "boolean" | "object" | "array" | "unknown";

export interface A2UIFunctionReturnMap {
  readonly string: string;
  readonly number: number;
  readonly boolean: boolean;
  readonly object: Readonly<Record<string, unknown>>;
  readonly array: readonly unknown[];
  readonly unknown: unknown;
}

export interface A2UIFunctionDefinition<
  Args extends z.AnyZodObject = z.AnyZodObject,
  ReturnKind extends A2UIFunctionReturnKind = A2UIFunctionReturnKind,
> {
  readonly name: string;
  readonly args: Args;
  readonly returns: ReturnKind;
  execute(args: z.output<Args>): A2UIFunctionReturnMap[ReturnKind];
  readonly description?: string;
}

export type A2UIComponentSchemas = Readonly<Record<string, z.AnyZodObject>>;

export type A2UIComponentDefinitions<
  Schemas extends A2UIComponentSchemas = A2UIComponentSchemas,
  Theme extends object = Record<string, unknown>,
> = {
  readonly [Name in keyof Schemas]: A2UIComponentDefinition<
    Schemas[Name],
    Theme
  >;
};

export interface A2UICatalog<
  Schemas extends A2UIComponentSchemas = A2UIComponentSchemas,
  Functions extends readonly A2UIFunctionDefinition[] =
    readonly A2UIFunctionDefinition[],
  ThemeSchema extends z.AnyZodObject | undefined = undefined,
> {
  readonly id: string;
  readonly themeSchema?: ThemeSchema;
  readonly components: A2UIComponentDefinitions<
    Schemas,
    NoInfer<CatalogTheme<ThemeSchema>>
  >;
  readonly functions: Readonly<Functions>;
}

export interface A2UICatalogDefinition<
  Schemas extends A2UIComponentSchemas,
  Functions extends readonly A2UIFunctionDefinition[],
  ThemeSchema extends z.AnyZodObject | undefined = undefined,
> {
  readonly id: string;
  readonly themeSchema?: ThemeSchema;
  readonly components: A2UIComponentDefinitions<
    Schemas,
    NoInfer<CatalogTheme<ThemeSchema>>
  >;
  readonly functions?: Functions;
}
