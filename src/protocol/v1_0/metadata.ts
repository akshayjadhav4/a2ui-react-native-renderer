import { z } from "zod/v4";
import type { A2UIExtensionMetadata } from "../../catalog/types.js";
import { cloneJson, isJsonObject } from "./json.js";

const extensionName = /^[\p{XID_Start}_]\p{XID_Continue}*$/u;

export const MetadataSchema = z
  .object({
    extensions: z
      .custom<Record<string, unknown>>(isJsonObject)
      .refine((extensions) =>
        Object.keys(extensions).every((key) => extensionName.test(key)),
      )
      .optional(),
  })
  .strict()
  .transform((metadata, context): A2UIExtensionMetadata => {
    try {
      const { extensions } = metadata;
      return Object.freeze(
        extensions === undefined
          ? {}
          : {
              extensions: cloneJson(extensions) as Readonly<
                Record<string, unknown>
              >,
            },
      );
    } catch {
      context.addIssue({
        code: "custom",
        path: ["extensions"],
        message: "A2UI extensions must contain JSON values",
      });
      return z.NEVER;
    }
  });
