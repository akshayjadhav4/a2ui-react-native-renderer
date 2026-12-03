import type {
  A2UIEngine as LegacyEngine,
  A2UIEngineOptions as LegacyOptions,
} from "../../engine/types.js";
import type { ActionMessage } from "./actions.js";
import type { PlacementError } from "./validatePlacement.js";
import type { RegisteredCatalog, SurfaceSnapshot } from "./surfaceGraph.js";
import type {
  CallAgentFunctionMessage,
  ExpressionErrorMessage,
  FunctionEnvelopeErrorMessage,
  RendererFunctionResponseMessage,
} from "./wireSchemas.js";
import type {
  RendererCapabilities,
  RendererCapabilitiesOptions,
  RendererDataModel,
} from "./rendererMetadata.js";

export type RendererMessage =
  | ActionMessage
  | CallAgentFunctionMessage
  | ExpressionErrorMessage
  | RendererFunctionResponseMessage
  | FunctionEnvelopeErrorMessage
  | {
      readonly version: "1.0";
      readonly error: Pick<
        PlacementError,
        "code" | "surfaceId" | "path" | "message"
      >;
    };

export interface EngineOptions extends Pick<
  LegacyOptions,
  "limits" | "onError"
> {
  readonly catalogs: readonly RegisteredCatalog[];
  readonly functionTimeoutMs?: number;
  readonly onRendererMessage?: (
    message: RendererMessage,
  ) => void | Promise<void>;
}

export interface Engine extends Pick<
  LegacyEngine,
  | "applyMessage"
  | "applyMessages"
  | "getSnapshot"
  | "subscribe"
  | "subscribeSurface"
  | "getErrors"
  | "dispose"
> {
  getSurface(surfaceId: string): SurfaceSnapshot | undefined;
  getRendererCapabilities(
    options?: RendererCapabilitiesOptions,
  ): RendererCapabilities;
  getRendererDataModel(
    surfaceIds: readonly string[],
  ): RendererDataModel | undefined;
}
