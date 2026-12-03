import type { A2UIResolvedChild } from "./types.js";

interface PropRules {
  readonly binding: object;
  readonly call: object;
  readonly action: object;
  readonly children: object;
}

type ResolvedProp<Value, Rules extends PropRules> = [
  NonNullable<Value>,
] extends [Rules["action"]]
  ? Value
  : [NonNullable<Value>] extends [Rules["children"]]
    ? readonly A2UIResolvedChild[] | Extract<Value, undefined>
    : Rules["binding"] extends NonNullable<Value>
      ? | ResolvedLiteral<
            Exclude<Value, Rules["binding"] | Rules["call"]>,
            Rules
          >
        | undefined
      : ResolvedLiteral<Value, Rules>;

type ResolvedLiteral<
  Value,
  Rules extends PropRules,
> = Value extends readonly (infer Item)[]
  ? readonly ResolvedProp<Item, Rules>[]
  : Value extends object
    ? ResolvedProps<Value, Rules>
    : Value;

/** Resolves the shared presenter shape using the selected protocol's wire values. */
export type ResolvedProps<Props extends object, Rules extends PropRules> = {
  readonly [Key in keyof Props]: ResolvedProp<Props[Key], Rules>;
} & {
  readonly [
    Key in keyof Props as Rules["binding"] extends NonNullable<Props[Key]>
      ? `set${Capitalize<string & Key>}`
      : never
  ]?: (
    value: Exclude<Props[Key], Rules["binding"] | Rules["call"] | undefined>,
  ) => void;
};
