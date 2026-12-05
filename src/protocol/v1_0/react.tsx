import { createElement, type ReactNode } from "react";
import {
  A2UIProvider as Provider,
  type A2UIProviderProps as ProviderProps,
} from "../../react/A2UIProvider.js";
import {
  A2UISurface as Surface,
  type A2UISurfaceProps as SurfaceProps,
} from "../../react/A2UISurface.js";
import { A2UIRendererContent } from "../../react/A2UIRenderer.js";
import { useEngineInstance } from "../../react/useEngineInstance.js";
import { useRenderingSurface } from "../../react/hooks.js";
import { createA2UIEngine, type EngineOptions } from "./core.js";
import type { AgentMessageSchema } from "./wireSchemas.js";
import type { z } from "zod/v4";

export type { Engine as A2UIEngine } from "./types.js";
import type { Engine as A2UIEngine } from "./types.js";
export type A2UIProviderProps = ProviderProps<A2UIEngine>;
export type A2UISurfaceProps = SurfaceProps<A2UIEngine>;
export const A2UIProvider: (props: A2UIProviderProps) => ReactNode = Provider;
export const A2UISurface: (props: A2UISurfaceProps) => ReactNode = Surface;
type ReadonlyMessage<Value> = Value extends object
  ? { readonly [Key in keyof Value]: ReadonlyMessage<Value[Key]> }
  : Value;
export type A2UIMessage = ReadonlyMessage<z.output<typeof AgentMessageSchema>>;

type RendererDisplayProps = Omit<A2UISurfaceProps, "engine" | "surfaceId">;
export type A2UIRendererProps = RendererDisplayProps &
  (
    | (EngineOptions & {
        readonly messages: readonly A2UIMessage[];
        readonly engine?: undefined;
      })
    | {
        readonly engine: A2UIEngine;
        readonly messages?: readonly A2UIMessage[];
        readonly catalogs?: never;
        readonly onRendererMessage?: never;
        readonly onError?: never;
        readonly limits?: never;
        readonly functionTimeoutMs?: never;
      }
  );

function createCurrentEngine(
  options: EngineOptions,
  latest: () => EngineOptions,
): A2UIEngine {
  // The core treats an absent transport as an immediate remote-call failure.
  const liveOptions = Object.defineProperties(
    { ...options },
    {
      onRendererMessage: { get: () => latest().onRendererMessage },
      onError: { get: () => latest().onError },
    },
  );
  return createA2UIEngine(liveOptions);
}

export function useA2UIEngine(options: EngineOptions): A2UIEngine {
  return useEngineInstance({ options }, createCurrentEngine, "useA2UIEngine");
}

export function useA2UISurface(surfaceId: string) {
  const surface = useRenderingSurface(surfaceId);
  if (surface !== undefined && surface.version !== "1.0")
    throw new Error("Use the legacy surface hook with a legacy engine");
  return surface;
}

export function A2UIRenderer(props: A2UIRendererProps): ReactNode {
  const engine = useEngineInstance(
    props.engine === undefined ? { options: props } : { engine: props.engine },
    createCurrentEngine,
    "A2UIRenderer",
  );
  return createElement(A2UIRendererContent, {
    ...props,
    engine,
    messages: props.messages ?? [],
  });
}
