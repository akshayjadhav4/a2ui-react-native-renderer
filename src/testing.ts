import {
  createA2UIEngine,
  type EngineOptions,
  type RendererMessage,
} from "./protocol/v1_0/core.js";
import type { ActionMessage } from "./protocol/v1_0/actions.js";

export type A2UITestHarnessOptions = Omit<
  EngineOptions,
  "onRendererMessage" | "onError"
>;
export interface A2UITestHarness {
  readonly engine: ReturnType<typeof createA2UIEngine>;
  getActions(): readonly ActionMessage[];
  getRendererMessages(): readonly RendererMessage[];
}

export function createA2UITestHarness(
  options: A2UITestHarnessOptions,
): A2UITestHarness {
  const messages: RendererMessage[] = [];
  const engine = createA2UIEngine({
    ...options,
    onRendererMessage: (message) => {
      messages.push(message);
    },
  });
  return Object.freeze({
    engine,
    getActions: () =>
      Object.freeze(
        messages.filter(
          (message): message is ActionMessage => "action" in message,
        ),
      ),
    getRendererMessages: () => Object.freeze([...messages]),
  });
}
