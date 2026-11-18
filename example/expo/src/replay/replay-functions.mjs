import { z } from "zod";
import { DynamicStringSchema } from "../../../../lib/module/protocol/v1_0/bindings.js";

/** @type {readonly import("../../../../lib/typescript/protocol/v1_0/functions.js").FunctionDefinition[]} */
export const replayFunctions = [
  {
    name: "validPreference",
    args: z.object({ text: DynamicStringSchema }).strict(),
    returnType: "boolean",
    execute: (/** @type {{ text: string }} */ { text }) =>
      !text || Boolean(text.trim()),
  },
  {
    name: "preferenceAdvice",
    args: z.object({ text: DynamicStringSchema }).strict(),
    returnType: "validationResult",
    execute: (/** @type {{ text: string }} */ { text }) =>
      text.trim().length > 0 && text.trim().length < 4
        ? {
            valid: false,
            severity: "warning",
            message: "A little more detail may help.",
          }
        : { valid: true },
  },
  {
    name: "describePreference",
    args: z.object({ text: DynamicStringSchema }).strict(),
    returnType: "string",
    allowedCallers: "agentOnly",
    execute: (/** @type {{ text: string }} */ { text }) => text.trim(),
  },
  {
    name: "checkAvailability",
    args: z
      .object({ text: DynamicStringSchema, placeId: DynamicStringSchema })
      .strict(),
    returnType: "validationResult",
  },
];

/** @param {import("../../../../lib/typescript/protocol/v1_0/wireSchemas.js").CallAgentFunctionMessage["callAgentFunction"]} request */
export function replayAvailability({ functionCallId, callFunction }) {
  const text = callFunction.args?.text;
  const unavailable =
    typeof text === "string" && text.trim().toLowerCase() === "outdoor seating";
  return {
    version: "1.0",
    agentFunctionResponse: {
      functionCallId,
      value:
        unavailable && callFunction.args?.placeId === "tamarind"
          ? {
              valid: false,
              severity: "error",
              message: "Little Tamarind has no outdoor tables in this demo.",
            }
          : { valid: true },
    },
  };
}
