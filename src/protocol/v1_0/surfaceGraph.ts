import type { z } from "zod";
import type { A2UIExtensionMetadata } from "../../catalog/types.js";
import type {
  A2UIRenderingCatalog,
  A2UIRenderingComponent,
  A2UIRenderingSurface,
} from "../../engine/internals.js";
import type { A2UIRegisteredComponent } from "../../engine/types.js";
import type { A2UIRendererError } from "../../errors/types.js";
import type { A2UIResourceLimits } from "../../validation/limits.js";
import { validateGraphUpdate } from "../../validation/validateGraph.js";
import {
  AccessibilitySchema,
  prepareAccessibility,
  type AccessibilityExpressions,
} from "./accessibility.js";
import { validateAction } from "./actions.js";
import { validateDynamicValue } from "./bindings.js";
import type { CheckRule, CheckableComponent } from "./checks.js";
import type { FunctionDefinition } from "./functions.js";
import { cloneJson } from "./json.js";
import {
  validatePlacement,
  type ComponentPlacement,
  type PlacementError,
} from "./validatePlacement.js";
import type { SurfaceMessageSchema } from "./wireSchemas.js";

export interface SurfaceComponent extends A2UIRenderingComponent {
  readonly catalogId: string;
  readonly checks?: readonly CheckRule[];
  readonly accessibility?: AccessibilityExpressions;
  readonly metadata?: A2UIExtensionMetadata;
}

export interface SurfaceSnapshot extends Omit<
  A2UIRenderingSurface,
  "theme" | "components"
> {
  readonly version: "1.0";
  readonly metadata?: A2UIExtensionMetadata;
  readonly components: Readonly<Record<string, SurfaceComponent>>;
}

export interface RegisteredCatalog extends A2UIRenderingCatalog {
  readonly protocolVersion?: string;
  readonly functions?: readonly FunctionDefinition[];
  readonly components: Readonly<
    Record<
      string,
      A2UIRegisteredComponent & ComponentPlacement & CheckableComponent
    >
  >;
}

export type SurfaceCreation = Extract<
  ReturnType<typeof SurfaceMessageSchema.parse>,
  { createSurface: unknown }
>["createSurface"];

export function createSurfaceGraphValidator(
  catalogs: ReadonlyMap<string, RegisteredCatalog>,
  limits: A2UIResourceLimits,
  reportError: (error: A2UIRendererError) => void,
  sendPlacementError: (error: PlacementError) => void,
) {
  function resolveCatalog(
    catalogId: string | undefined,
    surfaceId: string,
    path: string,
    componentId?: string,
  ): RegisteredCatalog | undefined {
    const catalog =
      catalogId === undefined ? undefined : catalogs.get(catalogId);
    const context = {
      severity: "error" as const,
      surfaceId,
      path,
      ...(catalogId === undefined ? {} : { catalogId }),
      ...(componentId === undefined ? {} : { componentId }),
    };
    if (catalog === undefined) {
      reportError({
        ...context,
        code: "UNKNOWN_CATALOG",
        message:
          catalogId === undefined
            ? "A2UI component has no catalog ID or surface default"
            : "A2UI catalog is not registered",
      });
      return undefined;
    }
    if (
      catalog.protocolVersion !== undefined &&
      catalog.protocolVersion !== "1.0"
    ) {
      reportError({
        ...context,
        code: "UNSUPPORTED_VERSION",
        message: "A2UI catalog does not support protocol 1.0",
      });
      return undefined;
    }
    return catalog;
  }

  function validateGraph(
    surfaceId: string,
    catalogId: string | undefined,
    current: SurfaceSnapshot["components"],
    components: NonNullable<SurfaceCreation["components"]>,
    operation: "createSurface" | "updateComponents",
  ):
    | Pick<SurfaceSnapshot, "rootId" | "components" | "pendingComponentIds">
    | undefined {
    const updates = [];
    for (const [index, component] of components.entries()) {
      const catalog = resolveCatalog(
        component["@catalogId"] ?? catalogId,
        surfaceId,
        `/${operation}/components/${String(index)}/@catalogId`,
        component.id,
      );
      if (catalog === undefined) return undefined;

      const definition = Object.hasOwn(catalog.components, component.component)
        ? catalog.components[component.component]
        : undefined;
      const legacyAccessibility =
        Object.hasOwn(component, "accessibility") &&
        definition !== undefined &&
        !Object.hasOwn(
          definition.schema.shape as z.ZodRawShape,
          "accessibility",
        );
      const attributes = component["@accessibility"];
      let accessibility: AccessibilityExpressions | undefined;
      if (attributes !== undefined || legacyAccessibility) {
        try {
          accessibility = prepareAccessibility(
            attributes ?? AccessibilitySchema.parse(component.accessibility),
          );
        } catch (cause) {
          reportError({
            code: "INVALID_COMPONENT_PROPS",
            message: "A2UI component has invalid @accessibility",
            severity: "error",
            surfaceId,
            catalogId: catalog.id,
            componentId: component.id,
            path: `/${operation}/components/${String(index)}/${attributes === undefined ? "accessibility" : "@accessibility"}`,
            cause,
          });
          return undefined;
        }
      }
      const wireChecks = component["@checks"];
      let checks: readonly CheckRule[] | undefined;
      if (wireChecks !== undefined) {
        try {
          if (definition !== undefined && definition.checkable !== true) {
            throw new TypeError("A2UI component does not support @checks");
          }
          for (const check of wireChecks) validateDynamicValue(check.condition);
          checks = cloneJson(wireChecks, true) as readonly CheckRule[];
        } catch (cause) {
          reportError({
            code: "INVALID_COMPONENT_PROPS",
            message: "A2UI component has invalid @checks",
            severity: "error",
            surfaceId,
            catalogId: catalog.id,
            componentId: component.id,
            path: `/${operation}/components/${String(index)}/@checks`,
            cause,
          });
          return undefined;
        }
      }
      const fields = { ...component };
      delete fields["@catalogId"];
      delete fields["@checks"];
      delete fields["@accessibility"];
      if (legacyAccessibility) delete fields.accessibility;
      const metadata = fields["@metadata"];
      delete fields["@metadata"];
      updates.push({
        component: fields,
        catalog,
        metadata: {
          catalogId: catalog.id,
          ...(checks === undefined ? {} : { checks }),
          ...(accessibility === undefined ? {} : { accessibility }),
          ...(metadata === undefined ? {} : { metadata }),
        },
      });
    }
    const validation = validateGraphUpdate({
      surfaceId,
      ...(catalogId === undefined ? {} : { catalogId }),
      getCatalog: (component) => catalogs.get(component.catalogId),
      current,
      updates,
      limits,
      validateExpressions(
        value: unknown,
        kind: "DYNAMIC" | "ACTION" | "CHECKABLE",
      ): void {
        if (kind === "DYNAMIC") validateDynamicValue(value);
        if (kind === "ACTION") validateAction(value);
      },
    });
    if (!validation.success) {
      const { error } = validation;
      const path = error.path?.replace(
        /^\/updateComponents\//,
        `/${operation}/`,
      );
      reportError({ ...error, ...(path === undefined ? {} : { path }) });
      return undefined;
    }

    const placementError = validatePlacement(
      surfaceId,
      validation.components,
      validation.edges,
      (component) => {
        const definitions = catalogs.get(component.catalogId)?.components;
        return definitions !== undefined &&
          Object.hasOwn(definitions, component.type)
          ? definitions[component.type]
          : undefined;
      },
    );
    if (placementError !== undefined) {
      reportError(placementError);
      sendPlacementError(placementError);
      return undefined;
    }

    return {
      rootId: Object.hasOwn(validation.components, "root") ? "root" : null,
      components: validation.components,
      pendingComponentIds: validation.pendingComponentIds,
    };
  }

  return { resolveCatalog, validateGraph };
}
