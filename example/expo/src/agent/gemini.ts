import { GoogleGenAI } from "@google/genai";
import { GeminiReplyError, readGeminiText } from "./gemini-events.mjs";

const defaultModel = "gemini-3.8-flash";

export async function* streamGeminiText(
  prompt: string,
  systemInstruction: string,
  signal: AbortSignal,
) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new Error("Missing GEMINI_API_KEY");

  const client = new GoogleGenAI({ apiKey });
  const model = process.env.GEMINI_MODEL?.trim() || defaultModel;
  const deadline = AbortSignal.timeout(30_000);
  try {
    const stream = await client.interactions.create(
      {
        model,
        input: prompt,
        store: false,
        stream: true,
        system_instruction: systemInstruction,
        generation_config: {
          max_output_tokens: 4000,
          ...(model === defaultModel ? { thinking_level: "low" } : {}),
        },
      },
      {
        fetchOptions: {
          signal: AbortSignal.any([signal, deadline]),
        },
      },
    );

    yield* readGeminiText(stream);
  } catch (error) {
    if (deadline.aborted && !signal.aborted)
      throw new GeminiReplyError("GEMINI_TIMEOUT");
    throw error;
  }
}
