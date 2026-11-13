import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { z } from "zod";

import { exportA2UIV1CatalogSchema } from "../../lib/module/catalog-schema.js";
import { DynamicStringSchema } from "../../lib/module/protocol/v1_0/bindings.js";
import { createA2UIEngine } from "../../lib/module/protocol/v1_0/core.js";
import { A2UISurfaceContent } from "../../lib/module/react/A2UISurface.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const catalog = {
  id: "urn:test:inventory",
  protocolVersion: "1.0",
  components: {
    Text: {
      schema: z.object({ text: DynamicStringSchema }).strict(),
      presenter: ({ props }) => React.createElement("Text", null, props.text),
    },
  },
  functions: [
    {
      name: "checkInventory",
      args: z.object({ sku: z.string() }).strict(),
      returnType: "string",
    },
    {
      name: "gestureOnly",
      args: z.object({ sku: z.string() }).strict(),
      requiresUserActivation: true,
      returnType: "string",
    },
  ],
};

function readSchema(name) {
  return JSON.parse(
    readFileSync(
      new URL(`../fixtures/a2ui/v1_0/${name}.json`, import.meta.url),
      "utf8",
    ),
  );
}

const agentSchema = readSchema("agent_to_renderer");
const ajv = new Ajv2020({ strict: false, validateFormats: false });
ajv.addSchema(readSchema("common_types"));
ajv.addSchema({
  $id: new URL("catalog.json", agentSchema.$id).href,
  ...exportA2UIV1CatalogSchema(catalog),
});
const validateAgent = ajv.compile(agentSchema);
const validateRenderer = ajv.compile(readSchema("renderer_to_agent"));

async function mount({ name = "checkInventory", onSend, sku = "SKU-1" } = {}) {
  const messages = [];
  const engine = createA2UIEngine({
    catalogs: [catalog],
    onRendererMessage(message) {
      messages.push(message);
      return onSend?.(message);
    },
  });
  engine.applyMessage({
    version: "1.0",
    createSurface: {
      surfaceId: "store",
      catalogId: catalog.id,
      dataModel: { sku },
      components: [
        {
          id: "root",
          component: "Text",
          text: { "@call": name, args: { sku: { "@path": "/sku" } } },
        },
      ],
    },
  });
  let view;
  await act(() => {
    view = TestRenderer.create(
      React.createElement(
        React.StrictMode,
        null,
        React.createElement(A2UISurfaceContent, {
          engine,
          surfaceId: "store",
          renderPending: ({ componentId }) =>
            React.createElement("Pending", { componentId }),
          renderFallback: ({ code }) =>
            React.createElement("Fallback", { code }),
        }),
      ),
    );
  });
  return { engine, messages, view };
}

async function respond(engine, response) {
  const envelope = { version: "1.0", agentFunctionResponse: response };
  assert.equal(
    validateAgent(envelope),
    true,
    ajv.errorsText(validateAgent.errors),
  );
  await act(() => engine.applyMessage(envelope));
}

async function unmount(engine, view) {
  await act(() => view.unmount());
  engine.dispose();
}

test("a binding sends one schema-valid request and renders only the matching reply", async () => {
  const { engine, messages, view } = await mount();
  try {
    assert.equal(view.root.findByType("Pending").props.componentId, "root");
    assert.equal(engine.getErrors().length, 0);
    assert.equal(messages.length, 1);
    assert.equal(
      validateRenderer(messages[0]),
      true,
      ajv.errorsText(validateRenderer.errors),
    );
    const { functionCallId, ...request } = messages[0].callAgentFunction;
    assert.deepEqual(request, {
      surfaceId: "store",
      callFunction: {
        "@call": "checkInventory",
        catalogId: catalog.id,
        args: { sku: "SKU-1" },
      },
    });

    await act(() =>
      engine.applyMessage({
        version: "1.0",
        updateDataModel: { surfaceId: "store", path: "/quantity", value: 1 },
      }),
    );
    await respond(engine, { functionCallId: "unrelated", value: "Wrong" });
    assert.equal(messages.length, 1);
    assert.equal(view.root.findAllByType("Pending").length, 1);

    await respond(engine, { functionCallId, value: "In stock" });
    await respond(engine, { functionCallId, value: "Duplicate" });
    assert.equal(view.root.findByType("Text").props.children, "In stock");
    assert.equal(view.root.findAllByType("Pending").length, 0);
    assert.equal(messages.length, 1);
  } finally {
    await unmount(engine, view);
  }
});

test("checks the response type and rejects a gesture-only binding before sending", async () => {
  const invalid = await mount();
  try {
    const { functionCallId } = invalid.messages[0].callAgentFunction;
    await act(() =>
      invalid.engine.applyMessage({
        version: "1.0",
        agentFunctionResponse: { functionCallId },
      }),
    );
    assert.equal(invalid.view.root.findAllByType("Pending").length, 1);
    assert.equal(invalid.engine.getErrors().at(-1).code, "INVALID_MESSAGE");
    await respond(invalid.engine, { functionCallId, value: 123 });
    assert.equal(invalid.view.root.findByType("Text").props.children, null);
    assert.equal(invalid.engine.getErrors().at(-1).code, "FUNCTION_ERROR");
    assert.equal(validateRenderer(invalid.messages[1]), true);
  } finally {
    await unmount(invalid.engine, invalid.view);
  }

  for (const options of [{ name: "gestureOnly" }, { sku: 123 }]) {
    const blocked = await mount(options);
    try {
      assert.equal(blocked.messages.length, 0);
      assert.equal(
        blocked.view.root.findByType("Fallback").props.code,
        "FUNCTION_ERROR",
      );
    } finally {
      await unmount(blocked.engine, blocked.view);
    }
  }
});

test("a rejected host send leaves pending state without resending the request", async () => {
  const { engine, messages, view } = await mount({
    onSend: async () => {
      throw new Error("Transport is closed");
    },
  });
  try {
    assert.equal(messages.length, 1);
    assert.equal(view.root.findByType("Text").props.children, null);
    assert.equal(engine.getErrors().at(-1).code, "FUNCTION_ERROR");
    assert.equal(view.root.findAllByType("Pending").length, 0);
  } finally {
    await unmount(engine, view);
  }
});
