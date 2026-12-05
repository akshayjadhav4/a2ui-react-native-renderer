import { EventType } from "@ag-ui/core";
import { EventSchema } from "@ag-ui/core/schemas";

export const JSONL = "application/x-ndjson";
export const A2UI_MESSAGE = "a2ui.message";
export const MAX_PROMPT_LENGTH = 240;
const MAX_LINE_LENGTH = 64 * 1024;

/** @param {string | undefined} code */
export function geminiErrorMessage(code) {
  switch (code) {
    case "A2UI_INVALID":
      return "Gemini generated a layout the app couldn’t render.";
    case "GEMINI_INCOMPLETE":
      return "Gemini stopped before finishing this reply. Try a shorter request or tap Retry.";
    case "GEMINI_TIMEOUT":
      return "Gemini took too long to finish. Tap Retry to try again.";
    case "GEMINI_RESPONSE_TOO_LARGE":
      return "Gemini’s reply was too large. Try a smaller request or tap Retry.";
    default:
      return "Gemini couldn’t complete this reply.";
  }
}

export async function* readAgentEvents(body) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += done
        ? decoder.decode()
        : decoder.decode(value, { stream: true });
      let newline;
      while ((newline = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (line.length > MAX_LINE_LENGTH)
          throw new Error("Agent event is too large");
        if (line.trim()) yield EventSchema.parse(JSON.parse(line));
      }
      if (buffer.length > MAX_LINE_LENGTH)
        throw new Error("Agent event is too large");
      if (done) {
        if (buffer.trim()) throw new Error("Incomplete agent event");
        return;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export { EventType };
