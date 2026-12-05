import { z } from "zod/v4";
import type { A2UIExtensionMetadata } from "../../catalog/types.js";
import { markA2UISchema } from "../schemaMarker.js";
import { cloneJson, isJsonObject } from "./json.js";
import { MetadataSchema } from "./metadata.js";
import {
  CallSchema,
  DynamicStringSchema,
  resolveExpression,
  validateDynamicValue,
} from "./bindings.js";
import type { InvokeFunction } from "./functions.js";
import { A2UIPendingFunctionCall } from "../../errors/functionInvocation.js";

export const ActionSchema = markA2UISchema(
  z
    .union([
      z
        .object({
          event: z
            .object({
              name: z.string(),
              userMessage: DynamicStringSchema.optional(),
              context: z
                .custom<Record<string, unknown>>(isJsonObject)
                .optional(),
            })
            .strict(),
        })
        .strict(),
      z.object({ functionCall: CallSchema }).strict(),
    ])
    .describe("A2UI:Action"),
  "Action",
  "1.0",
);

export type Action = z.infer<typeof ActionSchema>;

export interface ActionMessage {
  readonly version: "1.0";
  readonly action: {
    readonly name: string;
    readonly surfaceId: string;
    readonly sourceComponentId: string;
    readonly timestamp: string;
    readonly context: Readonly<Record<string, unknown>>;
    readonly userMessage?: string;
    readonly metadata?: A2UIExtensionMetadata;
  };
}

export function validateAction(value: unknown): void {
  if (value === undefined) return;
  const action = ActionSchema.parse(value);
  if ("functionCall" in action) {
    validateDynamicValue(action.functionCall);
    return;
  }
  const { event } = action;
  validateDynamicValue(event.userMessage);
  for (const expression of Object.values(event.context ?? {})) {
    validateDynamicValue(expression);
  }
}

export function resolveAction(
  action: unknown,
  input: {
    readonly surfaceId: string;
    readonly sourceComponentId: string;
    readonly scopePath: string;
    readonly dataModel: unknown;
    readonly collectionIndex?: number | undefined;
    readonly invoke: InvokeFunction;
    readonly metadata?: A2UIExtensionMetadata | undefined;
  },
): ActionMessage | undefined {
  const parsed = ActionSchema.parse(action);
  const resolve = (value: unknown): unknown =>
    resolveExpression(
      value,
      input.dataModel,
      input.scopePath,
      input.collectionIndex,
      input.invoke,
    );

  if ("functionCall" in parsed) {
    resolve(parsed.functionCall);
    return undefined;
  }
  const { event } = parsed;
  const metadata = MetadataSchema.optional().parse(input.metadata);
  const userMessage = resolve(event.userMessage);
  if (userMessage !== undefined && typeof userMessage !== "string") {
    throw new TypeError("A2UI action userMessage must resolve to a string");
  }

  const context = Object.fromEntries(
    Object.entries(event.context ?? {}).map(([key, value]) => [
      key,
      resolve(value),
    ]),
  );
  const detachedContext = cloneJson(context, true) as Readonly<
    Record<string, unknown>
  >;

  return Object.freeze({
    version: "1.0",
    action: Object.freeze({
      name: event.name,
      surfaceId: input.surfaceId,
      sourceComponentId: input.sourceComponentId,
      timestamp: new Date().toISOString(),
      context: detachedContext,
      ...(userMessage === undefined ? {} : { userMessage }),
      ...(metadata === undefined ? {} : { metadata }),
    }),
  });
}

export function resolveActionWithAgent(
  action: unknown,
  input: Parameters<typeof resolveAction>[1],
  isCurrent: () => boolean,
  onPause: () => void,
): ActionMessage | undefined | Promise<ActionMessage | undefined> {
  const completed = new Map<number, { value: unknown; nextIndex: number }>();
  let index = 0;
  const invoke: InvokeFunction = (call, resolveArgument) => {
    const position = index++;
    const previous = completed.get(position);
    if (previous !== undefined) {
      index = previous.nextIndex;
      return previous.value;
    }
    const value = input.invoke(call, resolveArgument);
    // A retry resumes after completed calls, including their nested arguments.
    completed.set(position, { value, nextIndex: index });
    return value;
  };
  function resolve():
    ActionMessage | undefined | Promise<ActionMessage | undefined> {
    if (!isCurrent()) return undefined;
    index = 0;
    try {
      return resolveAction(action, { ...input, invoke });
    } catch (cause) {
      if (!(cause instanceof A2UIPendingFunctionCall)) throw cause;
      onPause();
      return cause.start().then(resolve);
    }
  }
  return resolve();
}
