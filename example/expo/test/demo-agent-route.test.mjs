import assert from "node:assert/strict";
import test from "node:test";

import { createShortlistHandler } from "../src/agent/shortlist-route.mjs";
import { EventType, JSONL, readAgentEvents } from "../src/agent/stream.mjs";

const postShortlist = createShortlistHandler({
  generate: async () => assert.fail("Hardcoded mode must not call Gemini"),
});

function request(signal, hardcoded = false) {
  return new Request("http://localhost/api/agent", {
    method: "POST",
    body: JSON.stringify({
      threadId: "demo-thread",
      runId: "demo-run",
      ...(hardcoded ? { forwardedProps: { mode: "hardcoded" } } : {}),
      messages: [{ id: "prompt", role: "user", content: "Find a dinner spot" }],
    }),
    signal,
  });
}

test("the agent sends text and the first A2UI card before the delayed update", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const response = await postShortlist(request(undefined, true));
  assert.equal(response.headers.get("content-type"), JSONL);
  const events = readAgentEvents(response.body);
  const next = async () => (await events.next()).value;
  try {
    assert.equal((await next()).type, EventType.RUN_STARTED);
    assert.equal((await next()).type, EventType.TEXT_MESSAGE_START);
    assert.match((await next()).delta, /fictional dinner spots/);
    const first = await next();
    assert.equal(first.name, "a2ui.message");
    assert.equal(first.value.createSurface.surfaceId, "demo-run");
    assert.equal(
      first.value.createSurface.components[1].price,
      "₹900–₹1,300 per person",
    );

    const received = [];
    const tail = (async () => {
      for await (const event of events) received.push(event);
    })();
    await Promise.resolve();
    t.mock.timers.tick(1999);
    assert.deepEqual(received, []);
    t.mock.timers.tick(1);
    await tail;
    assert.deepEqual(
      received.map(({ type }) => type),
      [
        EventType.TEXT_MESSAGE_CONTENT,
        EventType.TEXT_MESSAGE_END,
        EventType.CUSTOM,
        EventType.RUN_FINISHED,
      ],
    );
    assert.equal(
      received[2].value.updateComponents.components[1].price,
      "₹500–₹800 per person",
    );
    assert.equal(received[3].runId, "demo-run");
  } finally {
    await events.return();
  }
});

test("aborting the request closes the stream ahead of the delayed card", async () => {
  const controller = new AbortController();
  const response = await postShortlist(request(controller.signal, true));
  const events = readAgentEvents(response.body);
  assert.equal((await events.next()).value.type, EventType.RUN_STARTED);
  controller.abort();
  const remaining = [];
  for await (const event of events) remaining.push(event.type);
  assert.deepEqual(remaining, [
    EventType.TEXT_MESSAGE_START,
    EventType.TEXT_MESSAGE_CONTENT,
    EventType.CUSTOM,
  ]);
});

test("the JSONL decoder preserves rupee signs and delimiters split across chunks", async () => {
  const event = {
    type: EventType.TEXT_MESSAGE_CONTENT,
    messageId: "reply",
    delta: "₹500",
  };
  const bytes = new TextEncoder().encode(JSON.stringify(event) + "\n");
  const body = new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  });
  const actual = [];
  for await (const event of readAgentEvents(body)) actual.push(event);
  assert.deepEqual(actual, [event]);
});

test("Gemini gets the user prompt and streams the generated cards", async () => {
  const post = createShortlistHandler({
    generate: async (prompt, signal) => {
      assert.equal(prompt, "Find a dinner spot");
      assert.equal(signal.aborted, false);
      return {
        markdown: "One fictional dinner spot.",
        cards: [
          {
            name: "Basil Kitchen",
            details: "Bandra",
            price: "₹600 per person",
            description: "Vegetarian tasting plates",
          },
        ],
      };
    },
  });
  const response = await post(request());
  const events = [];
  for await (const event of readAgentEvents(response.body)) events.push(event);
  assert.equal(
    events.find((event) => event.type === EventType.TEXT_MESSAGE_CONTENT).delta,
    "One fictional dinner spot.",
  );
  assert.equal(
    events.find((event) => event.type === EventType.CUSTOM).value.createSurface
      .components[1].name,
    "Basil Kitchen",
  );
  assert.equal(events.at(-1).type, EventType.RUN_FINISHED);
});

test("a Gemini failure ends the run without emitting fixture text or cards", async () => {
  const post = createShortlistHandler({
    generate: async () => {
      throw new Error("Sensitive upstream error");
    },
  });
  const response = await post(request());
  const events = [];
  for await (const event of readAgentEvents(response.body)) events.push(event);
  assert.deepEqual(
    events.map((event) => event.type),
    [EventType.RUN_STARTED, EventType.RUN_ERROR],
  );
  assert.equal(events[1].code, "GEMINI_FAILED");
  assert.doesNotMatch(events[1].message, /Sensitive upstream error/);
});
