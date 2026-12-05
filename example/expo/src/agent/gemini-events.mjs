export class GeminiReplyError extends Error {
  /** @param {"GEMINI_INCOMPLETE" | "GEMINI_TIMEOUT" | "GEMINI_FAILED" | "GEMINI_RESPONSE_TOO_LARGE"} code */
  constructor(code) {
    super(code);
    this.code = code;
  }
}

/** @param {AsyncIterable<import("@google/genai").Interactions.InteractionSSEEvent>} events */
export async function* readGeminiText(events) {
  for await (const event of events) {
    if (event.event_type === "error")
      throw new GeminiReplyError("GEMINI_FAILED");
    if (
      event.event_type === "step.delta" &&
      event.delta.type === "text" &&
      event.delta.text
    ) {
      yield event.delta.text;
    }
    if (event.event_type !== "interaction.completed") continue;

    const { status } = event.interaction;
    if (status === "completed") return;
    // The SDK emits this checkpoint before it continues the same decode.
    if (status === "requires_continuation") continue;
    throw new GeminiReplyError(
      status === "incomplete" || status === "budget_exceeded"
        ? "GEMINI_INCOMPLETE"
        : "GEMINI_FAILED",
    );
  }
  throw new GeminiReplyError("GEMINI_FAILED");
}
