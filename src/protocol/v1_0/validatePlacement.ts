import type { A2UIRendererError } from "../../errors/types.js";
import type {
  A2UIComponentGraph,
  ValidatedComponent,
} from "../../validation/validateGraph.js";

export interface ComponentPlacement {
  readonly allowedParents?: readonly string[];
  readonly allowedChildren?: readonly string[];
}

type Component = ValidatedComponent & { readonly catalogId: string };
type PlacementCode = "UNALLOWED_PARENT" | "UNALLOWED_CHILD";

export type PlacementError = A2UIRendererError & {
  readonly code: PlacementCode;
  readonly surfaceId: string;
  readonly path: string;
};

export function validatePlacement(
  surfaceId: string,
  components: A2UIComponentGraph<Component>,
  edges: ReadonlyMap<string, readonly string[]>,
  getPlacement: (component: Component) => ComponentPlacement | undefined,
): PlacementError | undefined {
  const root = components.root;
  if (
    root !== undefined &&
    disallows(getPlacement(root)?.allowedParents, "Surface")
  ) {
    return placementError(surfaceId, root, "UNALLOWED_PARENT", "Surface");
  }

  for (const parent of Object.values(components)) {
    const allowedChildren = getPlacement(parent)?.allowedChildren;
    for (const childId of edges.get(parent.id) ?? []) {
      // Streamed references become checkable when their definitions arrive.
      if (!Object.hasOwn(components, childId)) continue;
      const child = components[childId];
      if (child === undefined) continue;
      if (disallows(getPlacement(child)?.allowedParents, parent.type)) {
        return placementError(
          surfaceId,
          child,
          "UNALLOWED_PARENT",
          parent.type,
        );
      }
      if (disallows(allowedChildren, child.type)) {
        return placementError(surfaceId, parent, "UNALLOWED_CHILD", child.type);
      }
    }
  }
  return undefined;
}

function disallows(
  allowed: readonly string[] | undefined,
  type: string,
): boolean {
  return allowed !== undefined && !allowed.includes(type);
}

function placementError(
  surfaceId: string,
  component: Component,
  code: PlacementCode,
  disallowedType: string,
): PlacementError {
  const relation = code === "UNALLOWED_PARENT" ? "parent" : "child";
  return {
    code,
    message: `A2UI component type "${component.type}" does not allow "${disallowedType}" as a ${relation}`,
    severity: "error",
    surfaceId,
    catalogId: component.catalogId,
    componentId: component.id,
    path: `/components/${component.id.replaceAll("~", "~0").replaceAll("/", "~1")}`,
  };
}
