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
import { startFunctionTimeout } from "./functionTimeout.js";
import { readDataPointer } from "../dataPointer.js";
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
  readonly isCurrent: () => boolean;
  readonly remove: () => void;
  readonly clearTimer: () => void;
  result?: CallResult;
}

let nextConnectionId = 0;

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
  functionTimeoutMs,
}: {
  getSurface: (surfaceId: string) => A2UIRenderingSurface | undefined;
  functionTimeoutMs: number;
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
    Map<A2UIRenderingComponent, Map<string, Request>>
  >();
  const connectionId = ++nextConnectionId;
  let nextCallId = 0;

  function settle(
    functionCallId: string,
    request: Request,
    result: CallResult,
    sent = true,
  ) {
    if (requestsById.get(functionCallId) !== request) return;
    requestsById.delete(functionCallId);
    request.clearTimer();
    if (!request.isCurrent()) {
      request.remove();
      request.finish();
      return;
    }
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
    const actionDataModel =
      context === "action" ? surface.dataModel : undefined;
    const getRequests = () =>
      actionRequests ?? requestsBySurface.get(surfaceId)?.get(component);

    return (catalogId, definition, call, resolveArgument) => {
      const dependencies = new Map<string, unknown>();
      const args = cloneJson(
        resolveFunctionArgs(definition, call, (argument) =>
          resolveArgument(argument, (path, value) => {
            dependencies.set(path, value);
          }),
        ),
        true,
      ) as Readonly<Record<string, unknown>>;
      const key = JSON.stringify([
        scopePath,
        catalogId,
        definition.name,
        args,
        [...dependencies.keys()],
      ]);
      const existing = getRequests()?.get(key);
      if (existing?.result !== undefined) {
        actionRequests?.delete(key);
        if ("error" in existing.result) throw existing.result.error;
        return existing.result.value;
      }

      const isCurrent = () => {
        const current = getSurface(surfaceId);
        if (current?.components[component.id] !== component) return false;
        if (context === "action") return current.dataModel === actionDataModel;
        try {
          for (const [path, value] of dependencies) {
            if (!Object.is(readDataPointer(current.dataModel, path), value))
              return false;
          }
        } catch {
          // A model shape change can make a formerly valid pointer invalid.
          return false;
        }
        return true;
      };

      throw new A2UIPendingFunctionCall(async () => {
        if (!isCurrent()) return;

        let requests = getRequests();
        if (requests === undefined) {
          let components = requestsBySurface.get(surfaceId);
          if (components === undefined) {
            components = new Map();
            requestsBySurface.set(surfaceId, components);
          }
          requests = new Map();
          components.set(component, requests);
        }
        const pending = requests.get(key);
        if (pending !== undefined) return pending.done;

        const functionCallId = `${String(connectionId)}:${String(++nextCallId)}`;
        const completion = createCompletion();
        const clearTimer = startFunctionTimeout(functionTimeoutMs, () => {
          settle(functionCallId, request, {
            error: new A2UIAgentFunctionError(
              definition.name,
              "A2UI agent function timed out",
            ),
          });
        });
        const request: Request = {
          surfaceId,
          definition,
          ...completion,
          isCurrent,
          remove() {
            requests.delete(key);
          },
          clearTimer,
        };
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

  function cancel(id: string, request: Request): void {
    requestsById.delete(id);
    request.clearTimer();
    request.remove();
    request.finish();
  }

  return {
    createInvoker,
    acceptResponse,
    reconcileSurface(surfaceId: string): void {
      for (const [id, request] of requestsById) {
        if (request.surfaceId === surfaceId && !request.isCurrent())
          cancel(id, request);
      }
      const components = requestsBySurface.get(surfaceId);
      if (components === undefined) return;
      for (const [component, requests] of components) {
        for (const [key, request] of requests) {
          if (!request.isCurrent()) requests.delete(key);
        }
        if (requests.size === 0) components.delete(component);
      }
      if (components.size === 0) requestsBySurface.delete(surfaceId);
    },
    deleteSurface(surfaceId: string): void {
      requestsBySurface.delete(surfaceId);
      for (const [id, request] of requestsById) {
        if (request.surfaceId === surfaceId) cancel(id, request);
      }
    },
    dispose(): void {
      for (const [id, request] of requestsById) cancel(id, request);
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
