import {
  createContext,
  createElement,
  useContext,
  type ReactNode,
} from "react";

import type { A2UIEngine } from "../engine/types.js";
import type { Engine } from "../protocol/v1_0/types.js";

export type A2UIContextEngine = A2UIEngine | Engine;

const A2UIEngineContext = createContext<A2UIContextEngine | null>(null);

export interface A2UIProviderProps<Engine = A2UIEngine> {
  readonly engine: Engine;
  readonly children?: ReactNode;
}

export function A2UIProvider({
  engine,
  children,
}: A2UIProviderProps<A2UIContextEngine>): ReactNode {
  return createElement(A2UIEngineContext.Provider, { value: engine }, children);
}

export function useA2UIEngineContext(): A2UIContextEngine {
  const engine = useContext(A2UIEngineContext);
  if (engine === null) {
    throw new Error("A2UISurface must be rendered inside A2UIProvider");
  }

  return engine;
}
