export { defineA2UICatalog } from "./protocol/v1_0/catalog.js";
export { defineA2UIComponent } from "./protocol/v1_0/catalog.js";
export { defineA2UIFunction } from "./protocol/v1_0/catalog.js";
export { createA2UIEngine } from "./protocol/v1_0/core.js";
export { useA2UIEngine } from "./protocol/v1_0/react.js";
export { A2UIProvider } from "./protocol/v1_0/react.js";
export { A2UIRenderer } from "./protocol/v1_0/react.js";
export { A2UISurface } from "./protocol/v1_0/react.js";
export { useA2UISurface } from "./protocol/v1_0/react.js";
export { useA2UIErrors, useA2UISurfaceIds } from "./react/hooks.js";
export { ActionSchema as A2UIActionSchema } from "./protocol/v1_0/actions.js";
export {
  ChildListSchema as A2UIChildListSchema,
  ComponentIdSchema as A2UIComponentIdSchema,
} from "./protocol/v0_9/commonSchemas.js";
export {
  DataBindingSchema as A2UIDataBindingSchema,
  DynamicBooleanSchema as A2UIDynamicBooleanSchema,
  DynamicNumberSchema as A2UIDynamicNumberSchema,
  DynamicStringListSchema as A2UIDynamicStringListSchema,
  DynamicStringSchema as A2UIDynamicStringSchema,
  DynamicValueSchema as A2UIDynamicValueSchema,
} from "./protocol/v1_0/bindings.js";

export type {
  A2UICatalog,
  A2UICatalogDefinition,
  A2UIComponentDefinition,
  A2UIComponentDefinitions,
  A2UIComponentSchemas,
  A2UIFunctionDefinition,
  A2UIFunctionReturnKind,
  A2UIFunctionReturnMap,
  A2UIPresenter,
  A2UIPresenterProps,
  A2UIResolvedProps,
} from "./protocol/v1_0/catalog.js";
export type {
  A2UIBindingScope,
  A2UIChildRenderer,
  A2UIResolvedChild,
  A2UIAccessibility,
  A2UIValidationState,
  A2UICheckResult,
  A2UIExtensionMetadata,
} from "./catalog/types.js";
export type {
  Action as A2UIAction,
  Action as A2UIComponentAction,
  ActionMessage as A2UIUserAction,
} from "./protocol/v1_0/actions.js";
export type { ChildList as A2UIChildList } from "./protocol/v0_9/commonSchemas.js";
export type { FunctionCall as A2UIFunctionCallValue } from "./protocol/v1_0/functions.js";
import type { z } from "zod/v4";
import type {
  DataBindingSchema,
  DynamicBooleanSchema,
  DynamicNumberSchema,
  DynamicStringSchema,
  DynamicStringListSchema,
  DynamicValueSchema,
} from "./protocol/v1_0/bindings.js";
export type A2UIDataBindingValue = z.output<typeof DataBindingSchema>;
export type A2UIDynamicBoolean = z.output<typeof DynamicBooleanSchema>;
export type A2UIDynamicNumber = z.output<typeof DynamicNumberSchema>;
export type A2UIDynamicString = z.output<typeof DynamicStringSchema>;
export type A2UIDynamicStringList = z.output<typeof DynamicStringListSchema>;
export type A2UIDynamicValue = z.output<typeof DynamicValueSchema>;
export type {
  A2UIRendererError,
  A2UIRendererErrorCode,
  A2UIRendererErrorSeverity,
} from "./errors/types.js";
export type { A2UIFallbackRenderer } from "./errors/DevelopmentFallback.js";
export type { A2UIDiagnosticsMode } from "./errors/diagnostics.js";
export type { A2UIEngine, A2UIMessage } from "./protocol/v1_0/react.js";
export type { A2UIEngineSnapshot } from "./engine/types.js";
export type {
  EngineOptions as A2UIEngineOptions,
  RendererMessage as A2UIRendererToAgentMessage,
} from "./protocol/v1_0/core.js";
export type {
  SurfaceSnapshot as A2UISurfaceSnapshot,
  SurfaceComponent as A2UIComponentSnapshot,
} from "./protocol/v1_0/surfaceGraph.js";
export type {
  RendererCapabilities as A2UIRendererCapabilities,
  RendererCapabilitiesOptions as A2UIRendererCapabilitiesOptions,
  RendererDataModel as A2UIRendererDataModel,
} from "./protocol/v1_0/rendererMetadata.js";
export type {
  CallAgentFunctionMessage,
  RendererFunctionResponseMessage,
} from "./protocol/v1_0/wireSchemas.js";
export {
  DEFAULT_A2UI_RESOURCE_LIMITS,
  type A2UIResourceLimits,
} from "./validation/limits.js";
export type { A2UIProviderProps } from "./protocol/v1_0/react.js";
export type { A2UIRendererProps } from "./protocol/v1_0/react.js";
export type { A2UISurfaceProps } from "./protocol/v1_0/react.js";
