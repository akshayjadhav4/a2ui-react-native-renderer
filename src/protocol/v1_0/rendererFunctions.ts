import type { A2UIRenderingSurface } from "../../engine/internals.js";
import { resolveExpression } from "./bindings.js";
import {
  executeFunction,
  InvalidFunctionCallError,
  prepareFunction,
  prepareFunctionResult,
  validateFunctionCaller,
  validateFunctionDefinition,
  type FunctionCall,
  type FunctionContext,
  type FunctionDefinition,
  type InvokeFunction,
} from "./functions.js";
import { cloneJson } from "./json.js";
import { startFunctionTimeout } from "./functionTimeout.js";
import type { RegisteredCatalog } from "./surfaceGraph.js";
import type {
  CallRendererFunction,
  RendererFunctionResponseMessage,
} from "./wireSchemas.js";

export function createRendererFunctions(
  catalogs: Iterable<RegisteredCatalog>,
  {
    getSurface,
    functionTimeoutMs,
    isDisposed,
    reportFailure,
    deliverMessage,
  }: {
    getSurface: (surfaceId: string) => A2UIRenderingSurface | undefined;
    functionTimeoutMs: number;
    isDisposed: () => boolean;
    reportFailure: (message: string, cause: unknown) => void;
    deliverMessage: (
      surfaceId: string | undefined,
      message: RendererFunctionResponseMessage,
    ) => Promise<void>;
  },
) {
  const functionsByCatalog = new Map<
    string,
    ReadonlyMap<string, FunctionDefinition>
  >();
  for (const catalog of catalogs) {
    if (
      catalog.protocolVersion !== undefined &&
      catalog.protocolVersion !== "1.0"
    )
      continue;
    const definitions = new Map<string, FunctionDefinition>();
    for (const definition of catalog.functions ?? []) {
      validateFunctionDefinition(definition);
      if (definitions.has(definition.name)) {
        throw new TypeError(
          `A2UI catalog "${catalog.id}" contains duplicate function "${definition.name}"`,
        );
      }
      definitions.set(definition.name, Object.freeze({ ...definition }));
    }
    functionsByCatalog.set(catalog.id, definitions);
  }
  const supportedCatalogIds = Object.freeze([...functionsByCatalog.keys()]);

  const receivedFunctionCallIds = new Set<string>();
  const pendingCalls = new Map<
    string,
    { readonly surfaceId: string | undefined; readonly cancel: () => void }
  >();

  function executeWithTimeout(
    functionCallId: string,
    surfaceId: string | undefined,
    execute: () => unknown,
  ): Promise<{ value: unknown } | { cause: unknown } | undefined> {
    return new Promise((resolve) => {
      function finish(
        result: { value: unknown } | { cause: unknown } | undefined,
      ): void {
        if (!pendingCalls.delete(functionCallId)) return;
        clearTimer();
        resolve(result);
      }
      const clearTimer = startFunctionTimeout(functionTimeoutMs, () => {
        finish({ cause: new Error("A2UI renderer function timed out") });
      });
      pendingCalls.set(functionCallId, {
        surfaceId,
        cancel() {
          finish(undefined);
        },
      });
      try {
        void Promise.resolve(execute()).then(
          (value) => {
            finish({ value });
          },
          (cause: unknown) => {
            finish({ cause });
          },
        );
      } catch (cause) {
        finish({ cause });
      }
    });
  }

  function getFunctionDefinition(
    call: FunctionCall,
    defaultCatalogId: string | undefined,
  ): FunctionDefinition {
    const name = call["@call"];
    const catalogId = call.catalogId ?? defaultCatalogId;
    const definition =
      catalogId === undefined
        ? undefined
        : functionsByCatalog.get(catalogId)?.get(name);
    if (definition === undefined) {
      throw new InvalidFunctionCallError(
        name,
        "A2UI function is not registered in the resolved catalog",
      );
    }
    return definition;
  }

  function createInvoker(
    defaultCatalogId: string | undefined,
    context: FunctionContext,
    invokeRemote?: (
      catalogId: string,
      definition: FunctionDefinition,
      ...args: Parameters<InvokeFunction>
    ) => unknown,
  ): InvokeFunction {
    return (call, resolveArgument) => {
      const definition = getFunctionDefinition(call, defaultCatalogId);
      const catalogId = call.catalogId ?? defaultCatalogId;
      if (
        catalogId !== undefined &&
        definition.execute === undefined &&
        invokeRemote !== undefined
      ) {
        validateFunctionCaller(definition, context);
        return invokeRemote(catalogId, definition, call, resolveArgument);
      }
      return executeFunction(definition, call, resolveArgument, context);
    };
  }

  async function answerRendererFunction({
    functionCallId,
    surfaceId,
    callFunction,
  }: CallRendererFunction): Promise<void> {
    if (receivedFunctionCallIds.has(functionCallId)) return;
    receivedFunctionCallIds.add(functionCallId);

    const surface = surfaceId === undefined ? undefined : getSurface(surfaceId);
    let failure: { cause: unknown } | undefined;
    let response: RendererFunctionResponseMessage["rendererFunctionResponse"];
    try {
      if (surfaceId !== undefined && surface === undefined) {
        throw new InvalidFunctionCallError(
          callFunction["@call"],
          "A2UI function surface does not exist",
        );
      }
      const definition = getFunctionDefinition(callFunction, undefined);
      const dataModel = surface === undefined ? {} : surface.dataModel;
      const invoke = createInvoker(callFunction.catalogId, "agent");
      const execute = prepareFunction(
        definition,
        callFunction,
        (argument) =>
          resolveExpression(
            cloneJson(argument),
            dataModel,
            "/",
            undefined,
            invoke,
          ),
        "agent",
      );
      const result = await executeWithTimeout(
        functionCallId,
        surfaceId,
        execute,
      );
      if (isDisposed()) return;
      if (result === undefined) {
        throw new Error("A2UI function surface was deleted");
      }
      if ("cause" in result) throw result.cause;
      const value = prepareFunctionResult(result.value, definition.returnType);
      response = { functionCallId, value: value === undefined ? null : value };
    } catch (cause) {
      failure = { cause };
      const invalid = cause instanceof InvalidFunctionCallError;
      response = {
        functionCallId,
        error: invalid
          ? {
              code: "INVALID_FUNCTION_CALL",
              message: "A2UI function call was rejected",
            }
          : {
              code: "EXECUTION_ERROR",
              message: "A2UI function execution failed",
            },
      };
    }
    if (isDisposed()) return;
    if (
      surfaceId !== undefined &&
      surface !== undefined &&
      getSurface(surfaceId) === undefined
    ) {
      response = {
        functionCallId,
        error: {
          code: "EXECUTION_ERROR",
          message: "A2UI function surface was deleted",
        },
      };
    }
    if ("error" in response) {
      reportFailure(response.error.message, failure?.cause);
    }
    await deliverMessage(surfaceId, {
      version: "1.0",
      rendererFunctionResponse: response,
    });
  }

  return {
    supportedCatalogIds,
    createInvoker,
    answerRendererFunction,
    deleteSurface(surfaceId: string): void {
      for (const call of pendingCalls.values()) {
        if (call.surfaceId === surfaceId) call.cancel();
      }
    },
    dispose(): void {
      for (const call of pendingCalls.values()) call.cancel();
      receivedFunctionCallIds.clear();
    },
  };
}
