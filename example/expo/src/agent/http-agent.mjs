import { HttpAgent } from "@ag-ui/client";
import { A2UI_MESSAGE } from "./stream.mjs";

/** @typedef {Pick<import("../../../../lib/typescript/protocol/v1_0/actions.js").ActionMessage["action"], "name" | "surfaceId" | "sourceComponentId" | "context">} GeminiAction */

export class AgentRunError extends Error {
  /** @param {string | undefined} code */
  constructor(code) {
    super("The demo agent could not finish.");
    this.code = code;
  }
}

/** @param {{
 * url: string;
 * fetch: NonNullable<ConstructorParameters<typeof HttpAgent>[0]["fetch"]>;
 * threadId: string;
 * runId: string;
 * prompt: string;
 * action?: GeminiAction;
 * hardcoded: boolean;
 * signal: AbortSignal;
 * appendText: (delta: string) => void;
 * applyOperation: (operation: unknown) => void;
 * }} options */
export async function runShortlist({
  url,
  fetch,
  threadId,
  runId,
  prompt,
  action,
  hardcoded,
  signal,
  appendText,
  applyOperation,
}) {
  if (signal.aborted) return;

  const agent = new HttpAgent({
    agentId: "a2ui-playground",
    url,
    fetch,
    threadId,
    initialMessages: [{ id: `${runId}-prompt`, role: "user", content: prompt }],
  });

  let matchesRun = false;
  let finished = false;
  let errorCode;
  const abort = () => agent.abortRun();
  signal.addEventListener("abort", abort, { once: true });

  try {
    await agent.runAgent(
      {
        runId,
        ...(hardcoded ? { forwardedProps: { mode: "hardcoded" } } : {}),
        ...(action ? { forwardedProps: { action } } : {}),
      },
      {
        onRunStartedEvent({ event }) {
          matchesRun = event.threadId === threadId && event.runId === runId;
        },
        onTextMessageContentEvent({ event }) {
          if (!signal.aborted && matchesRun) appendText(event.delta);
        },
        onCustomEvent({ event }) {
          if (!signal.aborted && matchesRun && event.name === A2UI_MESSAGE) {
            applyOperation(event.value);
          }
        },
        onRunFinishedEvent({ event, outcome }) {
          finished =
            matchesRun &&
            event.threadId === threadId &&
            event.runId === runId &&
            outcome === "success";
        },
        onRunErrorEvent({ event }) {
          if (matchesRun && !signal.aborted) errorCode = event.code;
        },
        onRunFailed() {
          // The app displays a retry in the transcript.
          return { stopPropagation: true };
        },
      },
    );
    if (!signal.aborted && !finished) {
      throw new AgentRunError(errorCode);
    }
  } finally {
    signal.removeEventListener("abort", abort);
  }
}
