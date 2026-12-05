import {
  inspectA2UISchemaBehavior,
  type A2UISchemaBehavior,
  type A2UISchemaProtocol,
} from "../catalog/schemaBehavior.js";

import type { A2UIRegisteredCatalog } from "../engine/types.js";
import type { A2UIRendererError } from "../errors/types.js";
import {
  isDataBinding,
  readDataPointer,
  resolveBindingPath,
} from "../protocol/v0_9/bindings.js";
import type { A2UIResourceLimits } from "./limits.js";

export interface ValidatedComponent {
  readonly id: string;
  readonly type: string;
  readonly props: Readonly<Record<string, unknown>>;
}

export type A2UIComponentGraph<
  Component extends ValidatedComponent = ValidatedComponent,
> = Readonly<Record<string, Component>>;

interface GraphUpdateInput<Component extends ValidatedComponent> {
  readonly schemaProtocol?: A2UISchemaProtocol;
  readonly surfaceId: string;
  readonly current: A2UIComponentGraph<Component>;
  readonly limits: A2UIResourceLimits;
  readonly validateExpressions?: (value: unknown, kind: ExpressionKind) => void;
}

export interface ValidateComponentUpdateInput extends GraphUpdateInput<ValidatedComponent> {
  readonly catalog: A2UIRegisteredCatalog;
  readonly updates: readonly Readonly<Record<string, unknown>>[];
}

type ValidateComponentUpdateResult<
  Component extends ValidatedComponent = ValidatedComponent,
> =
  | {
      readonly success: true;
      readonly components: A2UIComponentGraph<Component>;
      readonly pendingComponentIds: readonly string[];
    }
  | GraphFailure;

interface GraphFailure {
  readonly success: false;
  readonly error: A2UIRendererError;
}

export function validateComponentUpdate({
  catalog,
  updates,
  ...input
}: ValidateComponentUpdateInput): ValidateComponentUpdateResult {
  const result = validateGraphUpdate({
    ...input,
    catalogId: catalog.id,
    getCatalog: () => catalog,
    updates: updates.map((component) => ({ component, catalog, metadata: {} })),
  });
  if (!result.success) return result;
  return {
    success: true,
    components: result.components,
    pendingComponentIds: result.pendingComponentIds,
  };
}

interface CatalogComponentUpdate<Metadata extends object> {
  readonly component: Readonly<Record<string, unknown>>;
  readonly catalog: Pick<A2UIRegisteredCatalog, "id" | "components">;
  readonly metadata: Metadata;
}

interface CatalogGraphUpdateInput<
  Metadata extends object,
> extends GraphUpdateInput<ValidatedComponent & Metadata> {
  readonly catalogId?: string;
  readonly getCatalog: (
    component: ValidatedComponent & Metadata,
  ) => Pick<A2UIRegisteredCatalog, "id" | "components"> | undefined;
  readonly updates: readonly CatalogComponentUpdate<Metadata>[];
}

export function validateGraphUpdate<Metadata extends object>({
  schemaProtocol = "0.9",
  surfaceId,
  catalogId,
  getCatalog,
  current,
  updates,
  limits,
  validateExpressions = validateDynamicPayload,
}: CatalogGraphUpdateInput<Metadata>) {
  const candidate: Record<string, ValidatedComponent & Metadata> = {
    ...current,
  };
  const updatedIds = new Set<string>();

  for (const [index, { component, catalog, metadata }] of updates.entries()) {
    const path = `/updateComponents/components/${String(index)}`;
    const id = component.id;
    if (typeof id !== "string" || id.length === 0) {
      return invalidReference(
        surfaceId,
        catalog.id,
        path,
        "Component is missing an id",
      );
    }

    if (updatedIds.has(id)) {
      return invalidReference(
        surfaceId,
        catalog.id,
        `${path}/id`,
        `Duplicate A2UI component id "${id}"`,
        id,
      );
    }
    updatedIds.add(id);

    const type = component.component;
    if (typeof type !== "string" || type.length === 0) {
      return invalidReference(
        surfaceId,
        catalog.id,
        `${path}/component`,
        `A2UI component "${id}" is missing a type`,
        id,
      );
    }

    const definition = Object.prototype.hasOwnProperty.call(
      catalog.components,
      type,
    )
      ? catalog.components[type]
      : undefined;
    if (definition === undefined) {
      return failure({
        code: "UNKNOWN_COMPONENT",
        message: `A2UI component type "${type}" is not registered`,
        severity: "error",
        surfaceId,
        catalogId: catalog.id,
        componentId: id,
        path: `${path}/component`,
      });
    }

    const props: Record<string, unknown> = { ...component };
    delete props.id;
    delete props.component;
    const parsedProps = definition.schema.safeParse(props);
    if (!parsedProps.success) {
      return failure({
        code: "INVALID_COMPONENT_PROPS",
        message: `A2UI component "${id}" has invalid properties`,
        severity: "error",
        surfaceId,
        catalogId: catalog.id,
        componentId: id,
        path: appendIssuePath(path, parsedProps.error.issues[0]?.path),
        cause: parsedProps.error,
      });
    }

    Object.defineProperty(candidate, id, {
      value: Object.freeze({
        ...metadata,
        id,
        type,
        props: freezeRecord(props),
      }),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }

  const componentIds = Object.keys(candidate);
  if (componentIds.length > limits.maxComponentsPerSurface) {
    return failure({
      code: "RESOURCE_LIMIT_EXCEEDED",
      message: `A2UI surface exceeds the ${String(limits.maxComponentsPerSurface)} component limit`,
      severity: "error",
      surfaceId,
      ...(catalogId === undefined ? {} : { catalogId }),
      path: "/updateComponents/components",
    });
  }

  const edges = new Map<string, readonly string[]>();
  const componentCatalogIds = new Map<string, string>();
  for (const component of Object.values(candidate)) {
    const catalog = getCatalog(component);
    if (catalog === undefined) {
      return failure({
        code: "UNKNOWN_CATALOG",
        message: `A2UI component "${component.id}" has no registered catalog`,
        severity: "error",
        surfaceId,
        componentId: component.id,
      });
    }
    componentCatalogIds.set(component.id, catalog.id);
    const definition = Object.prototype.hasOwnProperty.call(
      catalog.components,
      component.type,
    )
      ? catalog.components[component.type]
      : undefined;
    if (definition === undefined) {
      return failure({
        code: "UNKNOWN_COMPONENT",
        message: `A2UI component type "${component.type}" is not registered`,
        severity: "error",
        surfaceId,
        catalogId: catalog.id,
        componentId: component.id,
      });
    }

    const references: string[] = [];
    try {
      collectBehaviorReferences(
        component.props,
        inspectA2UISchemaBehavior(definition.schema, schemaProtocol),
        references,
        validateExpressions,
      );
    } catch (cause) {
      return failure({
        code: "BINDING_ERROR",
        message: `A2UI component "${component.id}" contains an invalid data path`,
        severity: "error",
        surfaceId,
        catalogId: catalog.id,
        componentId: component.id,
        path: `/components/${escapePointerToken(component.id)}`,
        cause,
      });
    }
    edges.set(component.id, Object.freeze(references));
  }

  const unresolvedIds = new Set<string>();
  for (const [componentId, references] of edges) {
    for (const reference of references) {
      if (reference.length === 0) {
        return invalidReference(
          surfaceId,
          componentCatalogIds.get(componentId),
          `/components/${escapePointerToken(componentId)}`,
          `A2UI component "${componentId}" has an empty child reference`,
          componentId,
        );
      }
      if (!edges.has(reference)) unresolvedIds.add(reference);
    }
  }
  if (unresolvedIds.size > limits.maxComponentsPerSurface) {
    return failure({
      code: "RESOURCE_LIMIT_EXCEEDED",
      message: `A2UI surface exceeds the ${String(limits.maxComponentsPerSurface)} pending component limit`,
      severity: "error",
      surfaceId,
      ...(catalogId === undefined ? {} : { catalogId }),
      path: "/updateComponents/components",
    });
  }

  const cycle = findCycle(edges);
  if (cycle !== undefined) {
    return invalidReference(
      surfaceId,
      componentCatalogIds.get(cycle),
      `/components/${escapePointerToken(cycle)}`,
      `A2UI component graph contains a cycle at "${cycle}"`,
      cycle,
    );
  }

  const depth = findMaximumDepth(edges);
  if (depth > limits.maxComponentDepth) {
    return failure({
      code: "RESOURCE_LIMIT_EXCEEDED",
      message: `A2UI component graph exceeds the ${String(limits.maxComponentDepth)} level depth limit`,
      severity: "error",
      surfaceId,
      ...(catalogId === undefined ? {} : { catalogId }),
      componentId: "root",
      path: "/components/root",
    });
  }

  return {
    success: true as const,
    components: freezeRecord(candidate),
    edges,
    pendingComponentIds: collectPendingFromRoot(edges),
  };
}

function collectPendingFromRoot(
  edges: ReadonlyMap<string, readonly string[]>,
): readonly string[] {
  if (!edges.has("root")) return Object.freeze(["root"]);

  const visited = new Set<string>();
  const pending = new Set<string>();
  const visit = (id: string): void => {
    if (visited.has(id)) return;
    visited.add(id);
    for (const childId of edges.get(id) ?? []) {
      if (edges.has(childId)) {
        visit(childId);
      } else {
        pending.add(childId);
      }
    }
  };
  visit("root");
  return Object.freeze(Array.from(pending));
}

type ExpressionKind = "DYNAMIC" | "ACTION" | "CHECKABLE";

function collectBehaviorReferences(
  value: unknown,
  behavior: A2UISchemaBehavior,
  references: string[],
  validateExpressions: (value: unknown, kind: ExpressionKind) => void,
): void {
  switch (behavior.type) {
    case "DYNAMIC":
    case "ACTION":
    case "CHECKABLE":
      validateExpressions(value, behavior.type);
      return;
    case "STRUCTURAL":
      if (Array.isArray(value)) {
        for (const reference of value) {
          if (typeof reference === "string") {
            references.push(reference);
          }
        }
        return;
      }
      if (isRecord(value)) {
        if (typeof value.componentId === "string") {
          references.push(value.componentId);
        }
        if (typeof value.path === "string") {
          validateBindingPath(value.path);
        }
      }
      return;
    case "COMPONENT_ID":
      if (typeof value === "string") {
        references.push(value);
      }
      return;
    case "ARRAY":
      if (Array.isArray(value)) {
        for (const item of value) {
          collectBehaviorReferences(
            item,
            behavior.element,
            references,
            validateExpressions,
          );
        }
      }
      return;
    case "OBJECT":
      if (isRecord(value)) {
        for (const [key, childBehavior] of Object.entries(behavior.shape)) {
          collectBehaviorReferences(
            value[key],
            childBehavior,
            references,
            validateExpressions,
          );
        }
      }
      return;
    case "STATIC":
      return;
  }
}

function validateDynamicPayload(value: unknown): void {
  if (isDataBinding(value)) {
    validateBindingPath(value.path);
    return;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      validateDynamicPayload(item);
    }
    return;
  }

  if (isRecord(value)) {
    for (const nested of Object.values(value)) {
      validateDynamicPayload(nested);
    }
  }
}

function validateBindingPath(path: string): void {
  readDataPointer(undefined, resolveBindingPath("/", path));
}

function findCycle(
  edges: ReadonlyMap<string, readonly string[]>,
): string | undefined {
  const visiting = new Set<string>();
  const visited = new Set<string>();

  const visit = (componentId: string): string | undefined => {
    if (visiting.has(componentId)) {
      return componentId;
    }
    if (visited.has(componentId)) {
      return undefined;
    }

    visiting.add(componentId);
    for (const childId of edges.get(componentId) ?? []) {
      if (!edges.has(childId)) continue;
      const cycle = visit(childId);
      if (cycle !== undefined) {
        return cycle;
      }
    }
    visiting.delete(componentId);
    visited.add(componentId);
    return undefined;
  };

  for (const componentId of edges.keys()) {
    const cycle = visit(componentId);
    if (cycle !== undefined) {
      return cycle;
    }
  }
  return undefined;
}

function findMaximumDepth(
  edges: ReadonlyMap<string, readonly string[]>,
): number {
  const depths = new Map<string, number>();
  const visit = (componentId: string): number => {
    const knownDepth = depths.get(componentId);
    if (knownDepth !== undefined) {
      return knownDepth;
    }

    const children = (edges.get(componentId) ?? []).filter((id) =>
      edges.has(id),
    );
    const depth = 1 + Math.max(0, ...children.map(visit));
    depths.set(componentId, depth);
    return depth;
  };

  return Math.max(0, ...Array.from(edges.keys(), visit));
}

function invalidReference(
  surfaceId: string,
  catalogId: string | undefined,
  path: string,
  message: string,
  componentId?: string,
): GraphFailure {
  return failure({
    code: "INVALID_REFERENCE",
    message,
    severity: "error",
    surfaceId,
    ...(catalogId === undefined ? {} : { catalogId }),
    ...(componentId === undefined ? {} : { componentId }),
    path,
  });
}

function failure(error: A2UIRendererError): GraphFailure {
  return { success: false, error: Object.freeze(error) };
}

function appendIssuePath(
  basePath: string,
  issuePath: PropertyKey[] | undefined,
): string {
  if (issuePath === undefined || issuePath.length === 0) {
    return basePath;
  }
  return `${basePath}/${issuePath.map((part) => escapePointerToken(String(part))).join("/")}`;
}

function escapePointerToken(value: string): string {
  return value.replaceAll("~", "~0").replaceAll("/", "~1");
}

function freezeRecord<Value>(
  value: Readonly<Record<string, Value>>,
): Readonly<Record<string, Value>> {
  return Object.freeze({ ...value });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
