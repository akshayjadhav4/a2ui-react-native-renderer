import { streamGeminiText } from "../../agent/gemini";
import { createGeminiReply } from "../../agent/gemini-reply.mjs";
import { createShortlistHandler } from "../../agent/shortlist-route.mjs";

export const POST = createShortlistHandler({
  generateOperations: createGeminiReply(streamGeminiText),
});
