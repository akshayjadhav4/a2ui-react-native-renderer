import { useEffect, useRef } from "react";
import {
  resolveA2UIResourceLimits,
  type A2UIResourceLimits,
} from "../validation/limits.js";

interface EngineConfiguration {
  readonly catalogs: readonly unknown[];
  readonly limits?: Partial<A2UIResourceLimits>;
  readonly functionTimeoutMs?: number;
}

/** Owns a stable engine while keeping transport and diagnostics callbacks current. */
export function useEngineInstance<
  Engine extends { dispose(): void },
  Options extends EngineConfiguration,
>(
  input: { readonly engine: Engine } | { readonly options: Options },
  createEngine: (options: Options, latest: () => Options) => Engine,
  owner: string,
): Engine {
  const current = "options" in input ? input.options : undefined;
  const latest = useRef(current);
  latest.current = current;
  const state = useRef<{
    engine: Engine;
    ownsEngine: boolean;
    functionTimeoutMs: number;
    catalogs: readonly unknown[];
    limits: A2UIResourceLimits;
    mounted: boolean;
    disposed: boolean;
  } | null>(null);
  if (state.current === null) {
    state.current = {
      engine:
        "engine" in input
          ? input.engine
          : createEngine(input.options, () => {
              if (latest.current === undefined)
                throw new Error("A2UI engine ownership changed");
              return latest.current;
            }),
      ownsEngine: current !== undefined,
      functionTimeoutMs: current?.functionTimeoutMs ?? 30_000,
      catalogs: [...(current?.catalogs ?? [])],
      limits: resolveA2UIResourceLimits(current?.limits),
      mounted: false,
      disposed: false,
    };
  } else {
    const previous = state.current;
    if (previous.ownsEngine !== (current !== undefined))
      throw new Error(
        `${owner} cannot switch between an owned and external engine after mounting`,
      );
    if ("engine" in input && previous.engine !== input.engine)
      throw new Error(`${owner} cannot replace its engine after mounting`);
    if (current !== undefined) {
      if (
        current.catalogs.length !== previous.catalogs.length ||
        current.catalogs.some(
          (catalog, index) => catalog !== previous.catalogs[index],
        )
      )
        throw new Error(`${owner} catalogs must remain stable while mounted`);
      const limits = resolveA2UIResourceLimits(current.limits);
      if (
        Object.entries(limits).some(
          ([name, value]) =>
            previous.limits[name as keyof A2UIResourceLimits] !== value,
        )
      )
        throw new Error(`${owner} limits must remain stable while mounted`);
      if ((current.functionTimeoutMs ?? 30_000) !== previous.functionTimeoutMs)
        throw new Error(
          `${owner} functionTimeoutMs must remain stable while mounted`,
        );
    }
  }
  useEffect(() => {
    const instance = state.current;
    if (!instance?.ownsEngine) return;
    instance.mounted = true;
    return () => {
      instance.mounted = false;
      void Promise.resolve().then(() => {
        if (!instance.mounted && !instance.disposed) {
          instance.disposed = true;
          instance.engine.dispose();
        }
      });
    };
  }, []);
  return state.current.engine;
}
