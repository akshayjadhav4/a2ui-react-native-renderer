import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { z } from "zod";
import { defineA2UICatalog } from "../../lib/module/index.js";
import { ActionSchema } from "../../lib/module/protocol/v1_0/actions.js";
import { DynamicStringSchema } from "../../lib/module/protocol/v1_0/bindings.js";
import { createA2UIEngine } from "../../lib/module/protocol/v1_0/core.js";
import { A2UISurfaceContent } from "../../lib/module/react/A2UISurface.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function readSchema(name) {
  return JSON.parse(
    readFileSync(
      new URL(`../fixtures/a2ui/v1_0/${name}.json`, import.meta.url),
      "utf8",
    ),
  );
}

const ajv = new Ajv2020({ strict: false, validateFormats: false });
ajv.addSchema(readSchema("common_types"));
ajv.addSchema({
  $id: "https://a2ui.org/specification/v1_0/catalog.json",
  $defs: { anyFunction: false },
});
const validate = ajv.compile(readSchema("renderer_to_agent"));

const catalog = defineA2UICatalog({
  id: "urn:test:form",
  components: {
    Form: {
      schema: z.object({
        value: DynamicStringSchema,
        action: ActionSchema,
      }),
      presenter: ({ props, dispatch }) =>
        React.createElement("NativeForm", {
          onChangeText: props.setValue,
          onSubmit: () => dispatch(props.action),
        }),
    },
  },
});

test("a mounted 1.0 form sends the latest edited value in a renderer-to-agent action", async () => {
  const messages = [];
  const engine = createA2UIEngine({
    catalogs: [catalog],
    onRendererMessage: (message) => {
      messages.push(message);
    },
  });
  engine.applyMessage({
    version: "1.0",
    createSurface: {
      surfaceId: "main",
      catalogId: catalog.id,
      dataModel: { name: "Ada", summary: "Saved" },
      components: [
        {
          id: "root",
          component: "Form",
          value: { "@path": "/name" },
          action: {
            event: {
              name: "submit",
              userMessage: { "@path": "/summary" },
              context: {
                input: {
                  name: { "@path": "/name" },
                  missing: { "@path": "/missing" },
                },
                path: "literal",
              },
            },
          },
        },
      ],
    },
  });
  let view;
  try {
    await act(() => {
      view = TestRenderer.create(
        React.createElement(A2UISurfaceContent, { engine, surfaceId: "main" }),
      );
    });
    const form = () => view.root.findByType("NativeForm");
    const submit = form().props.onSubmit;
    await act(() => form().props.onChangeText("Grace"));
    await act(() => submit());
    assert.equal(messages.length, 1);
    const [message] = messages;
    assert.equal(validate(message), true, ajv.errorsText(validate.errors));
    assert.equal(message.version, "1.0");
    assert.deepEqual(message.action, {
      name: "submit",
      surfaceId: "main",
      sourceComponentId: "root",
      timestamp: message.action.timestamp,
      userMessage: "Saved",
      context: { input: { name: "Grace" }, path: "literal" },
    });
    assert.equal(
      new Date(message.action.timestamp).toISOString(),
      message.action.timestamp,
    );
    assert.ok(Object.isFrozen(message.action.context.input));
    await act(() =>
      engine.applyMessage({
        version: "1.0",
        updateDataModel: { surfaceId: "main", path: "/summary", value: 123 },
      }),
    );
    await act(() => submit());
    assert.equal(messages.length, 1);
    assert.equal(engine.getErrors().at(-1).code, "INVALID_MESSAGE");
  } finally {
    await act(() => view?.unmount());
    engine.dispose();
  }
});
