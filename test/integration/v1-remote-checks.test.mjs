import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { z } from "zod";

import { A2UIChildListSchema } from "../../lib/module/index.js";
import { exportA2UIV1CatalogSchema } from "../../lib/module/catalog-schema.js";
import { ActionSchema } from "../../lib/module/protocol/v1_0/actions.js";
import { DynamicStringSchema } from "../../lib/module/protocol/v1_0/bindings.js";
import { createA2UIEngine } from "../../lib/module/protocol/v1_0/core.js";
import { A2UISurfaceContent } from "../../lib/module/react/A2UISurface.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function makeCatalog(execute) {
  return {
    id: "urn:test:form",
    protocolVersion: "1.0",
    functions: [
      {
        name: "available",
        args: z.object({ name: z.string() }),
        returnType: "boolean",
      },
      { name: "reserve", args: z.object({}), returnType: "string" },
      { name: "localLabel", args: z.object({}), returnType: "string", execute },
      {
        name: "gestureOnly",
        args: z.object({}),
        returnType: "string",
        execute,
        requiresUserActivation: true,
      },
    ],
    components: {
      Form: {
        checkable: true,
        schema: z
          .object({
            action: ActionSchema.optional(),
            children: A2UIChildListSchema,
          })
          .strict(),
        presenter: ({ props, validation, dispatch, renderChild }) =>
          React.createElement(
            "Form",
            { validation, onPress: () => dispatch(props.action) },
            props.children.map(({ id, basePath }) => renderChild(id, basePath)),
          ),
      },
      Label: {
        schema: z.object({ text: DynamicStringSchema }).strict(),
        presenter: ({ componentId, props }) =>
          React.createElement("Label", { componentId, text: props.text }),
      },
    },
  };
}

const call = (name, args = {}) => ({ "@call": name, args });

function readSchema(name) {
  return JSON.parse(
    readFileSync(
      new URL(`../fixtures/a2ui/v1_0/${name}.json`, import.meta.url),
      "utf8",
    ),
  );
}

async function withForm(fields, run) {
  const messages = [];
  const catalog = makeCatalog(fields.execute);
  const rendererSchema = readSchema("renderer_to_agent");
  const ajv = new Ajv2020({ strict: false, validateFormats: false });
  ajv.addSchema(readSchema("common_types"));
  ajv.addSchema({
    $id: new URL("catalog.json", rendererSchema.$id).href,
    ...exportA2UIV1CatalogSchema(catalog),
  });
  const validateRenderer = ajv.compile(rendererSchema);
  const engine = createA2UIEngine({
    catalogs: [catalog],
    onRendererMessage: (message) => {
      messages.push(message);
    },
  });
  const components = [
    { id: "stable", component: "Label", text: "Always visible" },
    ...(fields.labels ?? []),
  ];
  engine.applyMessage({
    version: "1.0",
    createSurface: {
      surfaceId: "form",
      catalogId: catalog.id,
      dataModel: { name: "Ada" },
      components: [
        {
          id: "root",
          component: "Form",
          children: components.map(({ id }) => id),
          ...(fields.action === undefined ? {} : { action: fields.action }),
          ...(fields.checks === undefined ? {} : { "@checks": fields.checks }),
        },
        ...components,
      ],
    },
  });
  let view;
  try {
    await act(() => {
      view = TestRenderer.create(
        React.createElement(A2UISurfaceContent, {
          engine,
          surfaceId: "form",
        }),
      );
    });
    await run({ engine, view, messages });
    for (const message of messages) {
      assert.equal(
        validateRenderer(message),
        true,
        ajv.errorsText(validateRenderer.errors),
      );
    }
  } finally {
    await act(() => view?.unmount());
    engine.dispose();
  }
}

async function reply(engine, { functionCallId }, result) {
  await act(() =>
    engine.applyMessage({
      version: "1.0",
      agentFunctionResponse: { functionCallId, ...result },
    }),
  );
}

const privateError = {
  error: { code: "PRIVATE_CODE", message: "Private server error" },
};

function assertExpressionError(message, request) {
  assert.deepEqual(message, {
    version: "1.0",
    error: {
      code: "EXPRESSION_ERROR",
      functionCallId: request.functionCallId,
      message: "A2UI agent function could not be resolved",
    },
  });
}

test("keeps a form mounted while remote checks run and uses fallback feedback on failure", async () => {
  await withForm(
    {
      checks: [
        {
          condition: call("available", { name: { "@path": "/name" } }),
          message: "Name could not be verified",
        },
      ],
    },
    async ({ engine, view, messages }) => {
      const validation = () => view.root.findByType("Form").props.validation;
      assert.equal(validation().isPending, true);
      assert.equal(validation().isValid, false);
      assert.equal(view.root.findByType("Label").props.text, "Always visible");
      await reply(engine, messages[0].callAgentFunction, { value: true });
      assert.deepEqual(validation(), {
        isValid: true,
        results: [{ valid: true }],
      });

      await act(() =>
        engine.applyMessage({
          version: "1.0",
          updateDataModel: { surfaceId: "form", path: "/name", value: "Grace" },
        }),
      );
      assert.equal(validation().isPending, true);
      const request = messages[1].callAgentFunction;
      await reply(engine, request, privateError);
      assert.deepEqual(validation(), {
        isValid: false,
        results: [
          {
            valid: false,
            message: "Name could not be verified",
            severity: "error",
          },
        ],
      });
      assertExpressionError(messages[2], request);
    },
  );
});

test("a failed binding resolves to null while its sibling stays mounted", async () => {
  await withForm(
    {
      labels: [{ id: "remote", component: "Label", text: call("reserve") }],
    },
    async ({ engine, view, messages }) => {
      const sibling = view.root.findByType("Label");
      const request = messages[0].callAgentFunction;
      await reply(engine, request, privateError);
      const [stable, remote] = view.root.findAllByType("Label");
      assert.equal(stable, sibling);
      assert.equal(remote.props.text, null);
      assertExpressionError(messages[1], request);
    },
  );
});

test("waits for action results and stops after a failed call without rerunning completed functions", async () => {
  let executions = 0;
  await withForm(
    {
      execute: () => `Label ${++executions}`,
      action: {
        event: {
          name: "submit",
          context: {
            label: call("localLabel"),
            first: call("reserve"),
            second: call("reserve"),
          },
        },
      },
    },
    async ({ engine, view, messages }) => {
      const press = () => view.root.findByType("Form").props.onPress();
      await act(press);
      assert.equal(executions, 1);
      assert.equal(messages.length, 1);
      await reply(engine, messages[0].callAgentFunction, { value: "first" });
      assert.equal(messages.length, 2);
      await reply(engine, messages[1].callAgentFunction, { value: "second" });
      assert.equal(executions, 1);
      assert.deepEqual(messages[2].action.context, {
        label: "Label 1",
        first: "first",
        second: "second",
      });

      await act(press);
      const request = messages[3].callAgentFunction;
      await reply(engine, request, privateError);
      assert.equal(messages.length, 5);
      assert.equal(executions, 2);
      assertExpressionError(messages[4], request);
    },
  );
});

test("a remote wait ends the gesture context for functions reached after the reply", async () => {
  let executions = 0;
  await withForm(
    {
      execute: () => String(++executions),
      action: {
        event: {
          name: "submit",
          context: {
            reservation: call("reserve"),
            label: call("gestureOnly"),
          },
        },
      },
    },
    async ({ engine, view, messages }) => {
      await act(() => view.root.findByType("Form").props.onPress());
      await reply(engine, messages[0].callAgentFunction, { value: "Reserved" });
      assert.equal(messages.length, 1);
      assert.equal(executions, 0);
      assert.equal(engine.getErrors().at(-1).code, "FUNCTION_ERROR");
    },
  );
});
