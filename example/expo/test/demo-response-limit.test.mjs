import assert from "node:assert/strict";
import test from "node:test";

import { createGeminiReply } from "../src/agent/gemini-reply.mjs";
import { PLAYGROUND_CATALOG_ID } from "../src/agent/playground-catalog.mjs";
import { runShortlist } from "../src/agent/http-agent.mjs";
import { createShortlistHandler } from "../src/agent/shortlist-route.mjs";

const limit = 64 * 1024;
const signal = new AbortController().signal;
const create = {
  version: "1.0",
  createSurface: {
    surfaceId: "bounded_reply",
    catalogId: PLAYGROUND_CATALOG_ID,
    components: [{ id: "root", component: "Text", text: "First card" }],
  },
};
const firstCard = `<a2ui-json>${JSON.stringify([create])}</a2ui-json>`;

for (const [name, chunk] of [
  ["one oversized chunk", "x".repeat(limit + 1)],
  ["UTF-8 bytes rather than character count", "₹".repeat(22_000)],
  [
    "an invalid component list before SDK validation",
    '<a2ui-json>[{"version":"1.0","updateComponents":{"surfaceId":"x","components":[' +
      "null,".repeat(14_000) +
      "null]}}]</a2ui-json>",
  ],
]) {
  test(`the Gemini reply limit rejects ${name} and closes the provider`, async () => {
    let closed = false;
    const generate = createGeminiReply(
      async function* (_prompt, _instructions, signal) {
        try {
          yield chunk;
          assert.fail("The provider must stop after the rejected chunk");
        } finally {
          closed = signal.aborted;
        }
      },
    );
    await assert.rejects(Array.fromAsync(generate("A card", signal)), {
      code: "GEMINI_RESPONSE_TOO_LARGE",
    });
    assert.equal(closed, true);
  });
}

test("the Gemini reply limit accepts a reply at the byte boundary", async () => {
  const generate = createGeminiReply(async function* () {
    yield "a".repeat(limit);
  });
  const parts = await Array.fromAsync(generate("A reply", signal));
  assert.equal(
    parts.map((part) => part.text ?? "").join(""),
    "a".repeat(limit),
  );
});

test("the Gemini reply limit counts all chunks while preserving earlier streamed UI", async () => {
  let closed = false;
  const generate = createGeminiReply(async function* () {
    try {
      yield firstCard;
      yield " ".repeat(limit - firstCard.length);
      yield "x";
      assert.fail("The provider must stop at the cumulative limit");
    } finally {
      closed = true;
    }
  });
  const received = [];
  await assert.rejects(
    async () => {
      for await (const part of generate("A card", signal)) received.push(part);
    },
    { code: "GEMINI_RESPONSE_TOO_LARGE" },
  );
  assert.deepEqual(
    received.flatMap((part) => (part.type === "a2ui" ? part.a2ui : [])),
    [create],
  );
  assert.equal(closed, true);
});

test("AG-UI reports an oversized reply and a retry gets its own byte budget", async () => {
  let attempts = 0;
  const responses = [];
  const post = createShortlistHandler({
    generateOperations: createGeminiReply(async function* () {
      if (attempts++ === 0) yield "x".repeat(limit + 1);
      else yield firstCard;
    }),
  });
  const run = (runId, applyOperation) =>
    runShortlist({
      url: "https://example.test/api/agent",
      fetch: async (_url, init) => {
        const response = await post(
          new Request("https://example.test/api/agent", init),
        );
        responses.push(response.clone().text());
        return response;
      },
      threadId: "bounded_reply",
      runId,
      prompt: "A card",
      hardcoded: false,
      signal,
      appendText: () => assert.fail("Rejected output must not reach the app"),
      applyOperation,
    });
  await assert.rejects(
    run("first", () => assert.fail("No UI expected")),
    {
      code: "GEMINI_RESPONSE_TOO_LARGE",
    },
  );
  assert.ok(
    (await responses[0]).includes(
      "Gemini’s reply was too large. Try a smaller request or tap Retry.",
    ),
  );
  const received = [];
  await run("retry", (operation) => received.push(operation));
  assert.deepEqual(received, [create]);
});
