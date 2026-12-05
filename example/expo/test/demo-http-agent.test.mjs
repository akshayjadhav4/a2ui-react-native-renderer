import assert from "node:assert/strict";
import test from "node:test";

import { createGeminiReply } from "../src/agent/gemini-reply.mjs";
import { readGeminiText } from "../src/agent/gemini-events.mjs";
import {
  PLAYGROUND_CATALOG_ID,
  playgroundSchemas,
} from "../src/agent/playground-catalog.mjs";
import { runShortlist } from "../src/agent/http-agent.mjs";
import { createShortlistHandler } from "../src/agent/shortlist-route.mjs";
import { A2UI_ENGINE_INTERNALS } from "../../../lib/module/engine/internals.js";
import { createA2UIEngine } from "../../../lib/module/protocol/v1_0/core.js";

function run(post, overrides = {}) {
  return runShortlist({
    url: "https://example.test/api/agent",
    fetch: async (url, init) => {
      const request = new Request(url, init);
      assert.equal(request.headers.get("accept"), "text/event-stream");
      const response = await post(request);
      assert.match(response.headers.get("content-type"), /^text\/event-stream/);
      return response;
    },
    threadId: "thread",
    runId: "run",
    prompt: "Dinner in Bandra",
    hardcoded: false,
    signal: new AbortController().signal,
    appendText: () => {},
    applyOperation: () => {},
    ...overrides,
  });
}

test("the Gemini route rejects malformed request bodies before calling the provider", async () => {
  const post = createShortlistHandler({
    generateOperations: async function* () {
      assert.fail("Invalid input reached the provider");
    },
  });
  for (const body of [null, "{", "null", "{}", new Uint8Array([0xff])]) {
    const response = await post(
      new Request("http://localhost/api/agent", { method: "POST", body }),
    );
    assert.equal(response.status, 400);
  }
});

test("the Gemini route rejects oversized bodies and cancels a chunked request", async () => {
  const post = createShortlistHandler({
    generateOperations: async function* () {
      assert.fail("Oversized input reached the provider");
    },
  });
  const url = "http://localhost/api/agent";
  const limit = 1024 * 1024;
  const declared = await post(
    new Request(url, {
      method: "POST",
      headers: { "Content-Length": String(limit + 1) },
      body: "{}",
    }),
  );
  assert.equal(declared.status, 413);

  let cancelled = false;
  let reads = 0;
  const body = new ReadableStream({
    pull(controller) {
      controller.enqueue(new Uint8Array(256 * 1024).fill(32));
      if (++reads === 12) controller.close();
    },
    cancel() {
      cancelled = true;
    },
  });
  const chunked = await post(
    new Request(url, { method: "POST", body, duplex: "half" }),
  );
  assert.equal(chunked.status, 413);
  assert.equal(cancelled, true);
  assert.ok(reads < 12);
});

test("the Gemini route accepts a split UTF-8 request at the byte limit", async () => {
  const prompt = "Dinner under ₹800";
  let received;
  const post = createShortlistHandler({
    generateOperations: async function* (input) {
      received = input;
      yield { type: "text", text: "Here are some ideas." };
    },
  });
  const encoder = new TextEncoder();
  const payload = JSON.stringify({
    threadId: "thread",
    runId: "run",
    messages: [{ id: "prompt", role: "user", content: prompt }],
  });
  const bytes = new Uint8Array(1024 * 1024).fill(32);
  bytes.set(encoder.encode(payload));
  const split = bytes.indexOf(encoder.encode("₹")[0]) + 1;
  const request = new Request("http://localhost/api/agent", {
    method: "POST",
    duplex: "half",
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(bytes.subarray(0, split));
        controller.enqueue(bytes.subarray(split));
        controller.close();
      },
    }),
  });
  const response = await post(request);
  assert.equal(response.status, 200);
  assert.match(await response.text(), /RUN_FINISHED/);
  assert.equal(received, prompt);
});

test(
  "overlapping Gemini runs keep text and surfaces in their own AG-UI stream",
  { timeout: 5000 },
  async () => {
    const resume = Promise.withResolvers();
    const post = createShortlistHandler({
      generateOperations: createGeminiReply(async function* (prompt) {
        yield `${prompt} intro.\n`;
        await resume.promise;
        const operation = {
          version: "1.0",
          createSurface: {
            surfaceId: "checklist",
            catalogId: PLAYGROUND_CATALOG_ID,
            components: [{ id: "root", component: "Text", text: prompt }],
          },
        };
        yield `<a2ui-json>${JSON.stringify([operation])}</a2ui-json>`;
      }),
    });
    const runs = ["First checklist", "Second checklist"].map(
      (prompt, index) => {
        const intro = Promise.withResolvers();
        const deltas = [];
        const operations = [];
        const done = run(post, {
          threadId: `thread-${index}`,
          runId: `run-${index}`,
          prompt,
          appendText(delta) {
            deltas.push(delta);
            intro.resolve();
          },
          applyOperation: (operation) => operations.push(operation),
        });
        return { prompt, intro: intro.promise, deltas, operations, done };
      },
    );
    try {
      await Promise.all(
        runs.map(({ intro, done }) => Promise.race([intro, done])),
      );
      for (const run of runs)
        assert.equal(run.deltas.join("").trim(), `${run.prompt} intro.`);
    } finally {
      resume.resolve();
      await Promise.all(runs.map(({ done }) => done));
    }
    for (const { prompt, deltas, operations } of runs) {
      assert.equal(deltas.join("").trim(), `${prompt} intro.`);
      assert.equal(operations.length, 1);
      assert.equal(operations[0].createSurface.components[0].text, prompt);
    }
  },
);

test("HttpAgent receives the first A2UI card before the second SSE update", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const first = Promise.withResolvers();
  const operations = [];
  const deltas = [];
  const complete = run(createShortlistHandler(), {
    hardcoded: true,
    appendText: (delta) => deltas.push(delta),
    applyOperation: (operation) => {
      operations.push(operation);
      first.resolve();
    },
  });
  await Promise.race([first.promise, complete]);
  assert.equal(operations[0].createSurface.surfaceId, "run");
  assert.equal(operations.length, 1);
  assert.equal(deltas.length, 1);
  t.mock.timers.tick(2000);
  await complete;
  assert.equal(operations[1].updateComponents.surfaceId, "run");
  assert.match(deltas.join(""), /sample prices per person/);
});

test("HttpAgent aborts the request when the chat retires a run", async () => {
  const controller = new AbortController();
  const first = Promise.withResolvers();
  const operations = [];
  let requestSignal;
  const post = createShortlistHandler();
  const complete = run(
    async (request) => {
      requestSignal = request.signal;
      return post(request);
    },
    {
      hardcoded: true,
      signal: controller.signal,
      applyOperation: (operation) => {
        operations.push(operation);
        first.resolve();
      },
    },
  );
  await Promise.race([first.promise, complete]);
  controller.abort();
  await complete;
  assert.equal(requestSignal.aborted, true);
  assert.equal(operations.length, 1);
});

test("HttpAgent rejects a provider failure without presenting a scripted reply", async () => {
  const post = createShortlistHandler({
    generate: async () => {
      throw new Error("provider failed");
    },
  });
  await assert.rejects(
    run(post, {
      appendText: () => assert.fail("Unexpected fixture text"),
      applyOperation: () => assert.fail("Unexpected fixture card"),
    }),
    /could not finish/,
  );
});

test("Live keeps parsing the same layout across a Gemini continuation", async () => {
  const layout = {
    version: "1.0",
    createSurface: {
      surfaceId: "cafes",
      catalogId: PLAYGROUND_CATALOG_ID,
      components: [{ id: "root", component: "Text", text: "Cafe guide" }],
    },
  };
  const json = JSON.stringify([layout]);
  const chunks = async function* () {
    yield {
      event_type: "step.delta",
      delta: {
        type: "text",
        text: `Cafe guide.\n<a2ui-json>${json.slice(0, 65)}`,
      },
    };
    yield {
      event_type: "interaction.completed",
      interaction: { status: "requires_continuation" },
    };
    yield {
      event_type: "step.delta",
      delta: { type: "text", text: `${json.slice(65)}</a2ui-json>` },
    };
    yield {
      event_type: "interaction.completed",
      interaction: { status: "completed" },
    };
  };
  const post = createShortlistHandler({
    generateOperations: createGeminiReply(() => readGeminiText(chunks())),
  });
  const operations = [];
  await run(post, {
    applyOperation: (operation) => operations.push(operation),
  });
  assert.deepEqual(operations, [layout]);
});

test("a terminal Gemini stop preserves partial text and returns an incomplete error", async () => {
  const chunks = async function* () {
    yield {
      event_type: "step.delta",
      delta: { type: "text", text: "Here is a guide." },
    };
    yield {
      event_type: "interaction.completed",
      interaction: { status: "incomplete" },
    };
  };
  const post = createShortlistHandler({
    generateOperations: createGeminiReply(() => readGeminiText(chunks())),
  });
  let text = "";
  await assert.rejects(
    run(post, {
      appendText: (delta) => {
        text += delta;
      },
      applyOperation: () => assert.fail("Unexpected surface"),
    }),
    { code: "GEMINI_INCOMPLETE" },
  );
  assert.equal(text, "Here is a guide.");
});

test("the Live endpoint streams validated model output through HttpAgent", async () => {
  const first = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const create = {
    version: "1.0",
    createSurface: {
      surfaceId: "checklist",
      catalogId: PLAYGROUND_CATALOG_ID,
      components: [
        { id: "root", component: "Column", children: ["title", "item"] },
        {
          id: "title",
          component: "Text",
          text: "Packing list",
          variant: "body",
        },
        {
          id: "item",
          component: "CheckBox",
          label: "Water bottle",
          value: { "@path": "/packed" },
        },
      ],
      dataModel: { packed: false },
    },
  };
  const update = {
    version: "1.0",
    updateDataModel: { surfaceId: "checklist", path: "/packed", value: true },
  };
  const post = createShortlistHandler({
    generateOperations: createGeminiReply(
      async function* (prompt, instructions) {
        assert.equal(prompt, "Make a packing checklist");
        assert.ok(instructions.includes(PLAYGROUND_CATALOG_ID));
        yield "Here's a packing checklist.\n<a2ui-json>[";
        yield JSON.stringify(create) + ",";
        await resume.promise;
        yield JSON.stringify(update) + "]</a2ui-json>";
      },
    ),
  });
  const received = [];
  let text = "";
  const done = run(post, {
    prompt: "Make a packing checklist",
    appendText: (delta) => {
      text += delta;
    },
    applyOperation: (operation) => {
      received.push(operation);
      first.resolve();
    },
  });
  try {
    await Promise.race([first.promise, done]);
    assert.deepEqual(received, [create]);
    assert.match(text, /packing checklist/);
  } finally {
    resume.resolve();
    await done;
  }
  assert.deepEqual(received, [create, update]);
});

test("Live submits the latest bound field value and retries in the same thread", async () => {
  const prompt = "Build a demo signup form";
  const buttonAction = {
    event: {
      name: "submit",
      context: { name: { "@path": "/name" }, choices: { "@path": "/choices" } },
    },
  };
  const form = {
    version: "1.0",
    createSurface: {
      surfaceId: "signup",
      catalogId: PLAYGROUND_CATALOG_ID,
      dataModel: { name: "", choices: [] },
      components: [
        {
          id: "root",
          component: "Column",
          children: ["name_field", "submit_form"],
        },
        {
          id: "name_field",
          component: "TextField",
          label: "Name",
          value: { "@path": "/name" },
        },
        {
          id: "submit_form",
          component: "Button",
          child: "submit_label",
          action: buttonAction,
        },
        { id: "submit_label", component: "Text", text: "Submit" },
      ],
    },
  };
  let action;
  const engine = createA2UIEngine({
    catalogs: [
      {
        id: PLAYGROUND_CATALOG_ID,
        components: Object.fromEntries(
          Object.entries(playgroundSchemas).map(([name, schema]) => [
            name,
            { schema },
          ]),
        ),
      },
    ],
    onRendererMessage(message) {
      const { name, surfaceId, sourceComponentId, context } = message.action;
      action = { name, surfaceId, sourceComponentId, context };
    },
  });
  let attempts = 0;
  const post = createShortlistHandler({
    generateOperations: createGeminiReply(async function* (input) {
      if (input === prompt) {
        yield `<a2ui-json>${JSON.stringify([form])}</a2ui-json>`;
        return;
      }
      assert.deepEqual(JSON.parse(input.split("\n")[1]), {
        originalRequest: prompt,
        action,
      });
      assert.deepEqual(action.context, {
        name: "Casey",
        choices: ["museum", "hike"],
      });
      if (++attempts === 1) throw new Error("Temporarily unavailable");
      yield "Demo submission received for Casey.";
    }),
  });
  try {
    await run(post, {
      prompt,
      runId: "generate",
      applyOperation: engine.applyMessage,
    });
    const renderer = engine[A2UI_ENGINE_INTERNALS];
    renderer.setDataValue("signup", "/name", "Casey");
    renderer.setDataValue("signup", "/choices", ["museum", "hike"]);
    renderer.dispatchAction("signup", "submit_form", "", buttonAction);
    await assert.rejects(run(post, { prompt, action, runId: "submit" }), {
      code: "GEMINI_FAILED",
    });
    const runs = [];
    let reply = "";
    await run(
      async (request) => {
        const { threadId, runId } = await request.clone().json();
        runs.push({ threadId, runId });
        return post(request);
      },
      {
        prompt,
        action,
        runId: "retry",
        appendText: (text) => {
          reply += text;
        },
      },
    );
    assert.deepEqual(runs, [{ threadId: "thread", runId: "retry" }]);
    assert.equal(reply, "Demo submission received for Casey.");
    assert.equal(attempts, 2);
  } finally {
    engine.dispose();
  }
});

test("the Live endpoint fails a malformed model response and rejects the old fixture flag", async () => {
  const post = createShortlistHandler({
    generateOperations: createGeminiReply(async function* () {
      yield '<a2ui-json>[{"version":';
    }),
  });
  await assert.rejects(
    run(post, {
      applyOperation: () => assert.fail("No fixture should be sent"),
    }),
    { code: "A2UI_INVALID" },
  );
  const response = await post(
    new Request("https://example.test/api/agent", {
      method: "POST",
      body: JSON.stringify({
        threadId: "thread",
        runId: "run",
        forwardedProps: { mode: "hardcoded" },
        messages: [{ id: "prompt", role: "user", content: "A list" }],
      }),
    }),
  );
  assert.equal(response.status, 400);
});

test("Live handles a text-only greeting and preserves an explicit error for invalid component IDs", async () => {
  let malformed = false;
  const post = createShortlistHandler({
    generateOperations: createGeminiReply(
      async function* (prompt, instructions) {
        assert.equal(prompt, "hi");
        assert.match(
          instructions,
          /use plain text.*greetings.*requests for text only/i,
        );
        assert.match(instructions, /current ranking needs verified standings/i);
        assert.match(
          instructions,
          /use native UI whenever it would make the answer easier to scan, compare, or interact with/i,
        );
        assert.doesNotMatch(instructions, /use (?:cards|table) for/i);
        assert.match(instructions, /Hyphens and spaces are invalid/);
        yield "Hello! How can I help?";
        if (malformed) {
          yield "<a2ui-json>" +
            JSON.stringify({
              version: "1.0",
              createSurface: {
                surfaceId: "workspace",
                catalogId: PLAYGROUND_CATALOG_ID,
                components: [
                  {
                    id: "root",
                    component: "Column",
                    children: ["header-text"],
                  },
                  { id: "header-text", component: "Text", text: "Workspace" },
                ],
              },
            }) +
            "</a2ui-json>";
        }
      },
    ),
  });
  let text = "";
  const options = {
    prompt: "hi",
    appendText: (delta) => {
      text += delta;
    },
    applyOperation: () => assert.fail("No surface should reach the renderer"),
  };
  await run(post, options);
  assert.equal(text, "Hello! How can I help?");
  malformed = true;
  text = "";
  await assert.rejects(run(post, options), { code: "A2UI_INVALID" });
  assert.equal(text, "Hello! How can I help?");
});
