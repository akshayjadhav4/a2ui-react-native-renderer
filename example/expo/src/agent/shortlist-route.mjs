import { A2uiError } from "@a2ui/agent";
import { EventEncoder } from "@ag-ui/encoder";
import { z } from "zod";
import { GeminiReplyError } from "./gemini-events.mjs";
import {
  extendShortlist,
  initialShortlist,
  REPLAY_DELAY,
  REPLAY_DETAIL,
  REPLAY_INTRO,
} from "../replay/shortlist-fixture.mjs";
import {
  A2UI_MESSAGE,
  EventType,
  JSONL,
  geminiErrorMessage,
  MAX_PROMPT_LENGTH,
} from "./stream.mjs";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
const maxRequestBytes = 1024 * 1024;
const actionSchema = z.object({
  name: z.literal("submit"),
  surfaceId: id,
  sourceComponentId: id,
  context: z
    .record(
      id,
      z.union([
        z.string().max(MAX_PROMPT_LENGTH),
        z.boolean(),
        z.array(z.string().max(MAX_PROMPT_LENGTH)).max(20),
        z.number(),
        z.null(),
      ]),
    )
    .refine((context) => Object.keys(context).length <= 20),
});
const inputSchema = z.object({
  threadId: id,
  runId: id,
  forwardedProps: z
    .object({
      mode: z.literal("hardcoded").optional(),
      action: actionSchema.optional(),
    })
    .strict()
    .optional(),
  messages: z.tuple([
    z.object({
      id,
      role: z.literal("user"),
      content: z.string().trim().min(1).max(MAX_PROMPT_LENGTH),
    }),
  ]),
});

function requestTooLarge() {
  return Response.json(
    { error: "The agent request is too large." },
    { status: 413 },
  );
}

/** @param {Request} request */
async function readRequestJson(request) {
  if (Number(request.headers.get("Content-Length")) > maxRequestBytes) {
    void request.body?.cancel().catch(() => {});
    return requestTooLarge();
  }
  if (!request.body) return null;

  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let body = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(body + decoder.decode());
      bytes += value.byteLength;
      if (bytes > maxRequestBytes) {
        void reader.cancel().catch(() => {});
        return requestTooLarge();
      }
      body += decoder.decode(value, { stream: true });
    }
  } catch {
    void reader.cancel().catch(() => {});
    return null;
  } finally {
    reader.releaseLock();
  }
}

/** @param {{ generateOperations?: ReturnType<typeof import("./gemini-reply.mjs").createGeminiReply>; generate?: (prompt: string, signal: AbortSignal) => Promise<{ markdown: string; cards: { name: string; details: string; description: string; price: string }[] }> }} [options] */
export function createShortlistHandler({ generate, generateOperations } = {}) {
  return async function postShortlist(request) {
    const bodyInput = await readRequestJson(request);
    if (bodyInput instanceof Response) return bodyInput;
    const input = inputSchema.safeParse(bodyInput);
    if (
      !input.success ||
      (generateOperations && input.data.forwardedProps?.mode) ||
      (!generateOperations && input.data.forwardedProps?.action)
    ) {
      return Response.json({ error: "Enter a prompt." }, { status: 400 });
    }

    const { threadId, runId, messages, forwardedProps } = input.data;
    const messageId = `${runId}-reply`;
    const encoder = new TextEncoder();
    const accept = request.headers.get("Accept");
    const sse = accept
      ?.split(",")
      .some((type) => type.split(";")[0].trim() === "text/event-stream")
      ? new EventEncoder()
      : undefined;
    const run = new AbortController();
    let timer;
    let cleanup = () => {};

    const body = new ReadableStream({
      start(controller) {
        const send = (event) => {
          if (!run.signal.aborted) {
            controller.enqueue(
              encoder.encode(
                sse ? sse.encode(event) : JSON.stringify(event) + "\n",
              ),
            );
          }
        };
        const close = () => {
          cleanup();
          controller.close();
        };
        const abort = () => {
          run.abort();
          close();
        };
        cleanup = () => {
          clearTimeout(timer);
          request.signal.removeEventListener("abort", abort);
        };
        if (request.signal.aborted) return abort();
        request.signal.addEventListener("abort", abort, { once: true });

        const textStart = () =>
          send({
            type: EventType.TEXT_MESSAGE_START,
            messageId,
            role: "assistant",
          });
        const text = (delta) =>
          send({ type: EventType.TEXT_MESSAGE_CONTENT, messageId, delta });
        const textEnd = () =>
          send({ type: EventType.TEXT_MESSAGE_END, messageId });
        const operation = (value) =>
          send({ type: EventType.CUSTOM, name: A2UI_MESSAGE, value });
        const finish = () => {
          send({ type: EventType.RUN_FINISHED, threadId, runId });
          close();
        };

        send({ type: EventType.RUN_STARTED, threadId, runId });
        if (forwardedProps?.mode === "hardcoded") {
          textStart();
          text(REPLAY_INTRO);
          operation(initialShortlist(runId));
          timer = setTimeout(() => {
            text(REPLAY_DETAIL);
            textEnd();
            operation(extendShortlist(runId));
            finish();
          }, REPLAY_DELAY);
          return;
        }

        void (async () => {
          let textStarted = false;
          try {
            if (generateOperations) {
              let hasReply = false;
              const prompt = messages[0].content;
              const action = forwardedProps?.action;
              const modelInput = action
                ? `Demo form submission\n${JSON.stringify({ originalRequest: prompt, action })}`
                : prompt;
              for await (const part of generateOperations(
                modelInput,
                run.signal,
              )) {
                if (run.signal.aborted) return;
                if (part.type === "text" && part.text) {
                  if (!textStarted) textStart();
                  textStarted = true;
                  hasReply ||= Boolean(part.text.trim());
                  text(part.text);
                } else if (part.type === "a2ui") {
                  for (const message of part.a2ui) {
                    // The playground accepts surfaces only. It does not expose a tool interface.
                    if (
                      "createSurface" in message ||
                      "updateComponents" in message ||
                      "updateDataModel" in message ||
                      "deleteSurface" in message
                    ) {
                      hasReply = true;
                      operation(message);
                    }
                  }
                }
              }
              if (run.signal.aborted) return;
              if (!hasReply) throw new Error("Gemini returned an empty reply");
              if (textStarted) textEnd();
              finish();
              return;
            }
            if (!generate) throw new Error("Gemini is not configured.");
            const reply = await generate(messages[0].content, run.signal);
            if (run.signal.aborted) return;
            const cards = reply.cards.map((card, index) => ({
              ...card,
              id: `restaurant-${index + 1}`,
              component: "Card",
            }));
            textStart();
            text(reply.markdown);
            textEnd();
            if (cards.length) operation(initialShortlist(runId, cards[0]));
            if (cards.length > 1) operation(extendShortlist(runId, cards));
            finish();
          } catch (error) {
            if (run.signal.aborted) return;
            if (textStarted) textEnd();
            const code =
              error instanceof A2uiError
                ? "A2UI_INVALID"
                : error instanceof GeminiReplyError
                  ? error.code
                  : "GEMINI_FAILED";
            send({
              type: EventType.RUN_ERROR,
              code,
              message: geminiErrorMessage(code),
            });
            close();
          }
        })();
      },
      cancel() {
        run.abort();
        cleanup();
      },
    });

    return new Response(body, {
      headers: {
        "Content-Type": sse?.getContentType() ?? JSONL,
        "Cache-Control": "no-store",
        Vary: "Accept",
      },
    });
  };
}
