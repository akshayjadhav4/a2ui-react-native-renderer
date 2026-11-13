import {
  A2UIFunctionInvocationError,
  A2UIPendingFunctionCall,
} from "../../errors/functionInvocation.js";
import type {
  A2UIRenderingComponent,
  A2UIRenderingSurface,
} from "../../engine/internals.js";
import {
  prepareFunctionResult,
  resolveFunctionArgs,
  validateFunctionCaller,
  type FunctionDefinition,
  type InvokeFunction,
} from "./functions.js";
import { cloneJson } from "./json.js";
import type {
  AgentFunctionResponse,
  CallAgentFunctionMessage,
} from "./wireSchemas.js";

type CallResult =
  { readonly value: unknown } | { readonly error: A2UIFunctionInvocationError };

interface Request {
  readonly surfaceId: string;
  readonly definition: FunctionDefinition;
  result?: CallResult;
}

export function createAgentFunctions({
  getSurface,
  deliverMessage,
  onSettled,
}: {
  getSurface: (surfaceId: string) => A2UIRenderingSurface | undefined;
  deliverMessage: (message: CallAgentFunctionMessage) => void | Promise<void>;
  onSettled: (surfaceId: string) => void;
}) {
  const requestsById = new Map<string, Request>();
  const requestsBySurface = new Map<
    string,
    WeakMap<A2UIRenderingComponent, Map<string, Request>>
  >();
  let nextCallId = 0;

  function settle(
    functionCallId: string,
    request: Request,
    result: CallResult,
  ) {
    if (requestsById.get(functionCallId) !== request) return;
    requestsById.delete(functionCallId);
    request.result = result;
    onSettled(request.surfaceId);
  }

  function invoke(
    surface: A2UIRenderingSurface,
    component: A2UIRenderingComponent,
    scopePath: string,
    catalogId: string,
    definition: FunctionDefinition,
    call: Parameters<InvokeFunction>[0],
    resolveArgument: Parameters<InvokeFunction>[1],
  ): unknown {
    validateFunctionCaller(definition, "binding");
    const { surfaceId } = surface;
    const args = cloneJson(
      resolveFunctionArgs(definition, call, resolveArgument),
      true,
    ) as Readonly<Record<string, unknown>>;
    const key = JSON.stringify([scopePath, catalogId, definition.name, args]);
    const existing = requestsBySurface.get(surfaceId)?.get(component)?.get(key);
    if (existing?.result !== undefined) {
      if ("error" in existing.result) throw existing.result.error;
      return existing.result.value;
    }

    throw new A2UIPendingFunctionCall(async () => {
      const current = getSurface(surfaceId);
      if (
        current === undefined ||
        current.dataModel !== surface.dataModel ||
        current.components[component.id] !== component
      )
        return;

      let components = requestsBySurface.get(surfaceId);
      if (components === undefined) {
        components = new WeakMap();
        requestsBySurface.set(surfaceId, components);
      }
      let requests = components.get(component);
      if (requests === undefined) {
        requests = new Map();
        components.set(component, requests);
      }
      if (requests.has(key)) return;

      const functionCallId = String(++nextCallId);
      const request: Request = { surfaceId, definition };
      requests.set(key, request);
      requestsById.set(functionCallId, request);
      try {
        await deliverMessage({
          version: "1.0",
          callAgentFunction: {
            functionCallId,
            surfaceId,
            callFunction: { "@call": definition.name, catalogId, args },
          },
        });
      } catch (cause) {
        settle(functionCallId, request, {
          error: new A2UIFunctionInvocationError(
            definition.name,
            "A2UI agent function request could not be sent",
            cause,
          ),
        });
      }
    });
  }

  function acceptResponse(response: AgentFunctionResponse): void {
    const { functionCallId } = response;
    const request = requestsById.get(functionCallId);
    if (request === undefined) return;
    const { name, returnType } = request.definition;
    let result: CallResult;
    try {
      if ("error" in response) {
        throw new A2UIFunctionInvocationError(
          name,
          "A2UI agent function failed",
        );
      }
      const value =
        returnType === "void" && response.value === null
          ? undefined
          : response.value;
      result = { value: prepareFunctionResult(value, returnType) };
    } catch (cause) {
      result = {
        error: new A2UIFunctionInvocationError(
          name,
          "A2UI agent function response failed",
          cause,
        ),
      };
    }
    settle(functionCallId, request, result);
  }

  return {
    invoke,
    acceptResponse,
    deleteSurface(surfaceId: string): void {
      requestsBySurface.delete(surfaceId);
      for (const [id, request] of requestsById) {
        if (request.surfaceId === surfaceId) requestsById.delete(id);
      }
    },
    dispose(): void {
      requestsById.clear();
      requestsBySurface.clear();
    },
  };
}
