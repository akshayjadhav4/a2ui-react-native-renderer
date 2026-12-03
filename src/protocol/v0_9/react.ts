import type { ReactNode } from "react";
import {
  A2UIProvider as Provider,
  type A2UIProviderProps,
} from "../../react/A2UIProvider.js";
import {
  A2UISurface as Surface,
  type A2UISurfaceProps,
} from "../../react/A2UISurface.js";

export const A2UIProvider: (props: A2UIProviderProps) => ReactNode = Provider;
export const A2UISurface: (props: A2UISurfaceProps) => ReactNode = Surface;
