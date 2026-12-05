import { z } from "zod/v4";

import type { A2UIComponentDefinition } from "./types.js";
import {
  inspectA2UISchemaBehavior,
  type A2UISchemaBehavior,
  type A2UISchemaProtocol,
} from "./schemaBehavior.js";

export function defineA2UIComponent<
  const Schema extends z.ZodObject,
  Theme extends object = Record<string, unknown>,
>(
  definition: A2UIComponentDefinition<Schema, Theme>,
): A2UIComponentDefinition<Schema, Theme> {
  validateA2UIComponentDefinition(definition);
  return Object.isFrozen(definition)
    ? definition
    : Object.freeze({ ...definition });
}

export function validateA2UIComponentDefinition(
  definition: {
    readonly schema: z.ZodObject;
    readonly presenter: unknown;
    readonly description?: string;
  },
  protocol: A2UISchemaProtocol = "0.9",
): void {
  if (!(definition.schema instanceof z.ZodObject)) {
    throw new TypeError("A2UI component schema must be a Zod object schema");
  }

  if (typeof definition.presenter !== "function") {
    throw new TypeError("A2UI component presenter must be a React component");
  }

  if (definition.description?.trim().length === 0) {
    throw new TypeError("A2UI component description must not be empty");
  }

  rejectSetterCollisions(
    inspectA2UISchemaBehavior(definition.schema, protocol),
  );
}

function rejectSetterCollisions(behavior: A2UISchemaBehavior): void {
  if (behavior.type === "ARRAY") {
    rejectSetterCollisions(behavior.element);
  }
  if (behavior.type !== "OBJECT") {
    return;
  }

  for (const [key, child] of Object.entries(behavior.shape)) {
    if (child.type === "DYNAMIC") {
      const setterName = `set${key.charAt(0).toUpperCase()}${key.slice(1)}`;
      if (setterName in behavior.shape) {
        throw new TypeError(
          `A2UI generated setter "${setterName}" conflicts with a schema property`,
        );
      }
    }
    rejectSetterCollisions(child);
  }
}
