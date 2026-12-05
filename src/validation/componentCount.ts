import type { A2UIRendererError } from "../errors/types.js";

interface ComponentListMessageRules {
  readonly versions: readonly string[];
  readonly operations: readonly string[];
}

/** Check the raw array length before Zod can allocate an issue per element. */
export function validateWireComponentCount(
  input: unknown,
  maximum: number,
  rules: ComponentListMessageRules,
): A2UIRendererError | undefined {
  if (!isRecord(input)) return;
  if (
    typeof input.version !== "string" ||
    !rules.versions.includes(input.version)
  )
    return;
  const operation = rules.operations.find((name) => name in input);
  if (operation === undefined) return;
  const body = input[operation];
  if (
    !isRecord(body) ||
    !Array.isArray(body.components) ||
    body.components.length <= maximum
  )
    return;
  return {
    code: "RESOURCE_LIMIT_EXCEEDED",
    message: `A2UI component list exceeds the ${String(maximum)} component limit`,
    severity: "error",
    path: `/${operation}/components`,
    ...(typeof body.surfaceId === "string"
      ? { surfaceId: body.surfaceId }
      : {}),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
