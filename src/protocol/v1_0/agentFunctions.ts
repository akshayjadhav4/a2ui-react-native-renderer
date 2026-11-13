import {
  A2UIAgentFunctionError,
  A2UIPendingFunctionCall,
} from "../../errors/functionInvocation.js";
import type {
  A2UIRenderingComponent,
  A2UIRenderingSurface,
} from "../../engine/internals.js";
import {
  prepareFunctionResult,
  resolveFunctionArgs,
  type FunctionDefinition,
  type InvokeFunction,
} from "./functions.js";
import { cloneJson } from "./json.js";
import type {
  AgentFunctionResponse,
  CallAgentFunctionMessage,
} from "./wireSchemas.js";

type CallResult =
  { readonly value: unknown } | { readonly error: A2UIAgentFunctionError };

interface Request {
  readonly surfaceId: string;
  readonly definition: FunctionDefinition;
  readonly done: Promise<void>;
  readonly finish: () => void;
  result?: CallResult;
}

type RemoteInvoker = (
  catalogId: string,
  definition: FunctionDefinition,
  ...args: Parameters<InvokeFunction>
) => unknown;

export function createAgentFunctions({
  getSurface,
  deliverMessage,
  onSettled,
  onFailure,
}: {
  getSurface: (surfaceId: string) => A2UIRenderingSurface | undefined;
  deliverMessage: (message: CallAgentFunctionMessage) => void | Promise<void>;
  onSettled: (surfaceId: string) => void;
  onFailure: (
    surfaceId: string,
    functionCallId: string | undefined,
    error: A2UIAgentFunctionError,
  ) => void;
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
    sent = true,
  ) {
    if (requestsById.get(functionCallId) !== request) return;
    requestsById.delete(functionCallId);
    request.result = result;
    request.finish();
    if ("error" in result)
      onFailure(
        request.surfaceId,
        sent ? functionCallId : undefined,
        result.error,
      );
    onSettled(request.surfaceId);
  }

  function createInvoker(
    surface: A2UIRenderingSurface,
    component: A2UIRenderingComponent,
    scopePath: string,
    context: "binding" | "action",
  ): RemoteInvoker {
    const actionRequests =
      context === "action" ? new Map<string, Request>() : undefined;
    const { surfaceId } = surface;
    const getRequests = () =>
      actionRequests ?? requestsBySurface.get(surfaceId)?.get(component);

    return (catalogId, definition, call, resolveArgument) => {
      const args = cloneJson(
        resolveFunctionArgs(definition, call, resolveArgument),
        true,
      ) as Readonly<Record<string, unknown>>;
      const key = JSON.stringify([scopePath, catalogId, definition.name, args]);
      const existing = getRequests()?.get(key);
      if (existing?.result !== undefined) {
        actionRequests?.delete(key);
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

        let requests = getRequests();
        if (requests === undefined) {
          let components = requestsBySurface.get(surfaceId);
          if (components === undefined) {
            components = new WeakMap();
            requestsBySurface.set(surfaceId, components);
          }
          requests = new Map();
          components.set(component, requests);
        }
        const pending = requests.get(key);
        if (pending !== undefined) return pending.done;

        const functionCallId = String(++nextCallId);
        const completion = createCompletion();
        const request: Request = { surfaceId, definition, ...completion };
        requests.set(key, request);
        requestsById.set(functionCallId, request);
        void send(functionCallId, request, {
          version: "1.0",
          callAgentFunction: {
            functionCallId,
            surfaceId,
            callFunction: { "@call": definition.name, catalogId, args },
          },
        });
        return completion.done;
      });
    };
  }

  async function send(
    functionCallId: string,
    request: Request,
    message: CallAgentFunctionMessage,
  ): Promise<void> {
    try {
      await deliverMessage(message);
    } catch (cause) {
      settle(
        functionCallId,
        request,
        {
          error: new A2UIAgentFunctionError(
            request.definition.name,
            "A2UI agent function request could not be sent",
            cause,
          ),
        },
        false,
      );
    }
  }

  function acceptResponse(response: AgentFunctionResponse): void {
    const { functionCallId } = response;
    const request = requestsById.get(functionCallId);
    if (request === undefined) return;
    const { name, returnType } = request.definition;
    let result: CallResult;
    try {
      if ("error" in response) {
        throw new A2UIAgentFunctionError(name, "A2UI agent function failed");
      }
      const value =
        returnType === "void" && response.value === null
          ? undefined
          : response.value;
      result = { value: prepareFunctionResult(value, returnType) };
    } catch (cause) {
      result = {
        error: new A2UIAgentFunctionError(
          name,
          "A2UI agent function response failed",
          cause,
        ),
      };
    }
    settle(functionCallId, request, result);
  }

  return {
    createInvoker,
    acceptResponse,
    deleteSurface(surfaceId: string): void {
      requestsBySurface.delete(surfaceId);
      for (const [id, request] of requestsById) {
        if (request.surfaceId === surfaceId) {
          requestsById.delete(id);
          request.finish();
        }
      }
    },
    dispose(): void {
      for (const request of requestsById.values()) request.finish();
      requestsById.clear();
      requestsBySurface.clear();
    },
  };
}

function createCompletion(): Pick<Request, "done" | "finish"> {
  let finish!: () => void;
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  return { done, finish };
}
