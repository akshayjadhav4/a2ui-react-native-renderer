import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { z } from "zod";

import { DynamicStringSchema } from "../../lib/module/protocol/v1_0/bindings.js";
import { createA2UIEngine } from "../../lib/module/protocol/v1_0/core.js";
import { A2UISurfaceContent } from "../../lib/module/react/A2UISurface.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const catalogId = "urn:test:function-lifecycle";

function setup(execute, functionTimeoutMs = 100) {
  const messages = [];
  const engine = createA2UIEngine({
    functionTimeoutMs,
    catalogs: [
      {
        id: catalogId,
        components: {
          Label: {
            schema: z.object({ text: DynamicStringSchema }),
            presenter: ({ props }) =>
              React.createElement("Label", { value: props.text }),
          },
        },
        functions: [
          {
            name: "lookup",
            args: z.object({ key: z.string() }),
            returnType: "string",
          },
          {
            name: "readDevice",
            args: z.object({}),
            returnType: "string",
            allowedCallers: "agentOnly",
            execute,
          },
        ],
      },
    ],
    onRendererMessage(message) {
      messages.push(message);
    },
  });
  return { engine, messages };
}

const lookup = (key) => ({ "@call": "lookup", args: { key } });

function create(engine, surfaceId, key = "initial") {
  engine.applyMessage({
    version: "1.0",
    createSurface: {
      surfaceId,
      catalogId,
      dataModel: { key },
      components: [
        { id: "root", component: "Label", text: lookup({ "@path": "/key" }) },
      ],
    },
  });
}

function change(engine, surfaceId, path, value) {
  engine.applyMessage({
    version: "1.0",
    updateDataModel: { surfaceId, path, value },
  });
}

function remove(engine, surfaceId) {
  engine.applyMessage({ version: "1.0", deleteSurface: { surfaceId } });
}

function requestId(messages, index = 0) {
  return messages[index].callAgentFunction.functionCallId;
}

function reply(engine, functionCallId, result) {
  engine.applyMessage({
    version: "1.0",
    agentFunctionResponse: { functionCallId, ...result },
  });
}

async function mount(engine, ...surfaceIds) {
  let view;
  await act(() => {
    view = TestRenderer.create(
      React.createElement(
        React.Fragment,
        null,
        ...surfaceIds.map((surfaceId) =>
          React.createElement(A2UISurfaceContent, {
            key: surfaceId,
            surfaceId,
            engine,
            renderPending: () => React.createElement("Pending", { surfaceId }),
          }),
        ),
      ),
    );
  });
  return view;
}

test("agent replies time out independently and a late reply cannot replace the fallback", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { engine, messages } = setup();
  create(engine, "slow");
  create(engine, "live");
  const view = await mount(engine, "slow", "live");
  try {
    const slow = requestId(messages);
    const live = requestId(messages, 1);
    await act(() => reply(engine, live, { value: "Live result" }));
    await act(() => t.mock.timers.tick(99));
    assert.equal(view.root.findByType("Pending").props.surfaceId, "slow");
    await act(() => t.mock.timers.tick(1));
    assert.deepEqual(
      view.root.findAllByType("Label").map(({ props }) => props.value),
      [null, "Live result"],
    );
    assert.equal(messages.length, 3);
    assert.equal(messages[2].error.functionCallId, slow);
    assert.equal(messages[2].error.code, "EXPRESSION_ERROR");
    assert.match(engine.getErrors().at(-1).message, /timed out/);
    await act(() => {
      reply(engine, slow, { value: "Too late" });
      reply(engine, live, { value: "Duplicate" });
    });
    assert.deepEqual(
      view.root.findAllByType("Label").map(({ props }) => props.value),
      [null, "Live result"],
    );
  } finally {
    await act(() => view.unmount());
    engine.dispose();
  }
});

test("superseded bindings discard old replies and re-request a previously used input", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { engine, messages } = setup();
  create(engine, "form");
  const view = await mount(engine, "form");
  try {
    const initial = requestId(messages);
    await act(() => change(engine, "form", "/unrelated", 1));
    assert.equal(messages.length, 1);
    await act(() => change(engine, "form", "/key", "second"));
    const second = requestId(messages, 1);
    const oldError = { error: { code: "OLD", message: "Old reply" } };
    await act(() => reply(engine, initial, oldError));
    assert.equal(engine.getErrors().length, 0);
    await act(() => change(engine, "form", "/key", "initial"));
    const current = requestId(messages, 2);
    assert.notEqual(initial, current);
    await act(() => reply(engine, second, { value: "Superseded" }));
    assert.equal(view.root.findAllByType("Pending").length, 1);
    await act(() => reply(engine, current, { value: "Current" }));
    assert.equal(view.root.findByType("Label").props.value, "Current");

    await act(() => change(engine, "form", "/key", "third"));
    const third = requestId(messages, 3);
    await act(() =>
      engine.applyMessage({
        version: "1.0",
        updateComponents: {
          surfaceId: "form",
          components: [{ id: "root", component: "Label", text: "Replaced" }],
        },
      }),
    );
    await act(() => {
      reply(engine, third, oldError);
      t.mock.timers.tick(100);
    });
    assert.equal(messages.length, 4);
    assert.equal(engine.getErrors().length, 0);
    assert.equal(view.root.findByType("Label").props.value, "Replaced");
  } finally {
    await act(() => view.unmount());
    engine.dispose();
  }
});

test("deletion and reconnect retire work and keep call IDs separate across engines", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const old = setup();
  create(old.engine, "removed");
  create(old.engine, "form");
  const oldView = await mount(old.engine, "removed", "form");
  await act(() => remove(old.engine, "removed"));
  await act(() =>
    reply(old.engine, requestId(old.messages), {
      error: { code: "OLD", message: "Deleted" },
    }),
  );
  assert.equal(old.engine.getErrors().length, 0);
  const retired = requestId(old.messages, 1);
  await act(() => old.engine.dispose());
  assert.equal(oldView.root.findAllByType("Pending").length, 0);
  await act(() => oldView.unmount());

  const next = setup();
  create(next.engine, "form");
  const nextView = await mount(next.engine, "form");
  try {
    const active = requestId(next.messages);
    assert.notEqual(active, retired);
    await act(() => {
      reply(old.engine, retired, { value: "Disconnected" });
      reply(next.engine, retired, { value: "Wrong connection" });
    });
    assert.equal(nextView.root.findAllByType("Pending").length, 1);
    await act(() => reply(next.engine, active, { value: "Reconnected" }));
    await act(() => t.mock.timers.tick(100));
    assert.equal(nextView.root.findByType("Label").props.value, "Reconnected");
    assert.equal(next.messages.length, 1);
    assert.equal(old.messages.length, 2);
  } finally {
    await act(() => nextView.unmount());
    next.engine.dispose();
  }
});

test("renderer calls report deletion and timeout once and stop replying on disposal", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const completions = [];
  const { engine, messages } = setup(
    () => new Promise((resolve) => completions.push(resolve)),
  );
  create(engine, "form");
  const call = (functionCallId, surfaceId) =>
    engine.applyMessage({
      version: "1.0",
      callRendererFunction: {
        functionCallId,
        ...(surfaceId === undefined ? {} : { surfaceId }),
        callFunction: { "@call": "readDevice", catalogId },
      },
    });
  call("slow");
  call("slow");
  call("deleted", "form");
  assert.equal(completions.length, 2);
  await act(() => remove(engine, "form"));
  assert.deepEqual(messages, [
    {
      version: "1.0",
      rendererFunctionResponse: {
        functionCallId: "deleted",
        error: {
          code: "EXECUTION_ERROR",
          message: "A2UI function surface was deleted",
        },
      },
    },
  ]);
  await act(() => completions[1]("Late after deletion"));
  await act(() => t.mock.timers.tick(100));
  assert.deepEqual(
    messages.map(({ rendererFunctionResponse }) => [
      rendererFunctionResponse.functionCallId,
      rendererFunctionResponse.error.code,
    ]),
    [
      ["deleted", "EXECUTION_ERROR"],
      ["slow", "EXECUTION_ERROR"],
    ],
  );

  call("disposed");
  engine.dispose();
  await act(() => {
    for (const finish of completions) finish("Late");
    t.mock.timers.tick(100);
  });
  assert.equal(messages.length, 2);
  assert.equal(engine.getErrors().length, 2);
});

test("a renderer result queued before surface deletion returns a correlated error", async () => {
  const { engine, messages } = setup(() => "Completed");
  try {
    create(engine, "form");
    await act(() => {
      engine.applyMessage({
        version: "1.0",
        callRendererFunction: {
          functionCallId: "queued",
          surfaceId: "form",
          callFunction: { "@call": "readDevice", catalogId },
        },
      });
      // Let execution settle before deleting the surface, with delivery still queued.
      return Promise.resolve().then(() => remove(engine, "form"));
    });
    assert.equal(messages.length, 1);
    assert.equal(messages[0].rendererFunctionResponse.functionCallId, "queued");
    assert.equal(
      messages[0].rendererFunctionResponse.error.code,
      "EXECUTION_ERROR",
    );
  } finally {
    engine.dispose();
  }
});

test("rejects timeout values the host timer cannot represent", () => {
  for (const timeout of [0, 1.5, Infinity, 2_147_483_648]) {
    assert.throws(() => setup(undefined, timeout), /functionTimeoutMs/);
  }
});
