import { z } from "zod";
import { ChecksSchema } from "./checks.js";

type WireObject = Record<string, unknown>;
type WireValue =
  null | boolean | number | string | readonly unknown[] | WireObject;

const VersionSchema = z.literal("1.0");
const SurfaceIdSchema = z.string();
const ExtensionKeyPattern = /^[\p{XID_Start}_]\p{XID_Continue}*$/u;

function isWireObject(value: unknown): value is WireObject {
  if (value === null || typeof value !== "object") return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

const DataModelSchema = z.custom<WireObject>(isWireObject);
const UpdateValueSchema = z.custom<WireValue>(
  (value) =>
    value === null ||
    typeof value === "boolean" ||
    typeof value === "string" ||
    (typeof value === "number" && Number.isFinite(value)) ||
    Array.isArray(value) ||
    isWireObject(value),
);

const MetadataSchema = z
  .object({
    extensions: DataModelSchema.refine((extensions) =>
      Object.keys(extensions).every((key) => ExtensionKeyPattern.test(key)),
    ).optional(),
  })
  .strict();

// Catalog-specific properties and dynamic expressions are validated after
// the renderer resolves the catalog and the component definition.
const ComponentSchema = z
  .object({
    id: z.string(),
    component: z.string().refine((name) => name !== "Surface"),
    "@catalogId": z.string().optional(),
    "@checks": ChecksSchema.optional(),
    "@accessibility": z
      .object({
        label: z.unknown().optional(),
        description: z.unknown().optional(),
        live: z.enum(["off", "polite", "assertive"]).optional(),
        hidden: z.unknown().optional(),
      })
      .strict()
      .optional(),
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
