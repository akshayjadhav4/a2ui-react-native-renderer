import { z } from "zod";
import { ChecksSchema } from "./checks.js";
import { AccessibilitySchema } from "./accessibility.js";
import { isJsonObject } from "./json.js";
import { MetadataSchema } from "./metadata.js";
import { FunctionCallSchema } from "./functions.js";

type WireObject = Record<string, unknown>;
type WireValue =
  null | boolean | number | string | readonly unknown[] | WireObject;

const VersionSchema = z.literal("1.0");
const SurfaceIdSchema = z.string();
const DataModelSchema = z.custom<WireObject>(isJsonObject);
const UpdateValueSchema = z.custom<WireValue>(
  (value) =>
    value === null ||
    typeof value === "boolean" ||
    typeof value === "string" ||
    (typeof value === "number" && Number.isFinite(value)) ||
    Array.isArray(value) ||
    isJsonObject(value),
);

// Catalog-specific properties and dynamic expressions are validated after
// the renderer resolves the catalog and the component definition.
const ComponentSchema = z
  .object({
    id: z.string(),
    component: z.string().refine((name) => name !== "Surface"),
    "@catalogId": z.string().optional(),
    "@checks": ChecksSchema.optional(),
    "@accessibility": AccessibilitySchema.optional(),
    "@metadata": MetadataSchema.optional(),
  })
  .passthrough();

const ComponentsSchema = z.array(ComponentSchema).min(1);

const CreateSurfaceMessageSchema = z
  .object({
    version: VersionSchema,
    createSurface: z
      .object({
        surfaceId: SurfaceIdSchema,
        catalogId: z.string().optional(),
        sendDataModel: z.boolean().optional(),
        components: ComponentsSchema.optional(),
        dataModel: DataModelSchema.optional(),
        metadata: MetadataSchema.optional(),
      })
      .strict(),
  })
  .strict();

const UpdateComponentsMessageSchema = z
  .object({
    version: VersionSchema,
    updateComponents: z
      .object({ surfaceId: SurfaceIdSchema, components: ComponentsSchema })
      .strict(),
  })
  .strict();

const UpdateDataModelMessageSchema = z
  .object({
    version: VersionSchema,
    updateDataModel: z
      .object({
        surfaceId: SurfaceIdSchema,
        path: z.string().optional(),
        value: UpdateValueSchema,
      })
      .strict(),
  })
  .strict();

const DeleteSurfaceMessageSchema = z
  .object({
    version: VersionSchema,
    deleteSurface: z.object({ surfaceId: SurfaceIdSchema }).strict(),
  })
  .strict();

export const SurfaceMessageSchema = z.union([
  CreateSurfaceMessageSchema,
  UpdateComponentsMessageSchema,
  UpdateDataModelMessageSchema,
  DeleteSurfaceMessageSchema,
]);

export const CallRendererFunctionMessageSchema = z
  .object({
    version: VersionSchema,
    callRendererFunction: z
      .object({
        functionCallId: z.string(),
        surfaceId: SurfaceIdSchema.optional(),
        callFunction: FunctionCallSchema.extend({ catalogId: z.string() }),
      })
      .strict(),
  })
  .strict();

const FunctionResponseIdSchema = z.object({ functionCallId: z.string() });
const AgentFunctionResponseMessageSchema = z
  .object({
    version: VersionSchema,
    agentFunctionResponse: z.union([
      FunctionResponseIdSchema.extend({ value: UpdateValueSchema }).strict(),
      FunctionResponseIdSchema.extend({
        error: z.object({ code: z.string(), message: z.string() }).strict(),
      }).strict(),
    ]),
  })
  .strict();

export const AgentMessageSchema = z.union([
  SurfaceMessageSchema,
  CallRendererFunctionMessageSchema,
  AgentFunctionResponseMessageSchema,
]);

export type AgentFunctionResponse = z.infer<
  typeof AgentFunctionResponseMessageSchema
>["agentFunctionResponse"];

export interface CallAgentFunctionMessage {
  readonly version: "1.0";
  readonly callAgentFunction: {
    readonly surfaceId: string;
    readonly functionCallId: string;
    readonly callFunction: {
      readonly "@call": string;
      readonly catalogId: string;
      readonly args: Readonly<WireObject>;
    };
  };
}

export type CallRendererFunction = z.infer<
  typeof CallRendererFunctionMessageSchema
>["callRendererFunction"];

interface FunctionError {
  readonly code: "INVALID_FUNCTION_CALL" | "EXECUTION_ERROR";
  readonly message: string;
}

export interface RendererFunctionResponseMessage {
  readonly version: "1.0";
  readonly rendererFunctionResponse: { readonly functionCallId: string } & (
    { readonly value: unknown } | { readonly error: FunctionError }
  );
}

export interface FunctionEnvelopeErrorMessage {
  readonly version: "1.0";
  readonly error: FunctionError & { readonly functionCallId: string };
}

export interface ExpressionErrorMessage {
  readonly version: "1.0";
  readonly error: {
    readonly code: "EXPRESSION_ERROR";
    readonly message: string;
    readonly functionCallId: string;
  };
}

export const FunctionCallIdMessageSchema = z.object({
  version: VersionSchema,
  callRendererFunction: z.object({ functionCallId: z.string() }),
});
