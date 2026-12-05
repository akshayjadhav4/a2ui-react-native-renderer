import { createA2UIEngine } from "../engine/engine.js";
import type { A2UIEngine, A2UIEngineOptions } from "../engine/types.js";
import { useEngineInstance } from "./useEngineInstance.js";

type StableEngineInput =
  | { readonly engine: A2UIEngine }
  | {
      readonly engine?: undefined;
      readonly catalogs: A2UIEngineOptions["catalogs"];
      readonly callbacks: Omit<A2UIEngineOptions, "catalogs">;
      readonly limits?: A2UIEngineOptions["limits"];
    };

export function useStableEngine(
  input: StableEngineInput,
  ownerName = "A2UIRenderer",
): A2UIEngine {
  return useEngineInstance(
    input.engine === undefined
      ? {
          options: {
            ...input.callbacks,
            catalogs: input.catalogs,
            ...(input.limits === undefined ? {} : { limits: input.limits }),
          },
        }
      : { engine: input.engine },
    (options, latest) =>
      createA2UIEngine({
        ...options,
        onAction: (action) => latest().onAction?.(action),
        onError: (error) => latest().onError?.(error),
      }),
    ownerName,
  );
}
