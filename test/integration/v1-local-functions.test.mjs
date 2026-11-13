import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { z } from "zod";

import { A2UIChildListSchema } from "../../lib/module/index.js";
import { ActionSchema } from "../../lib/module/protocol/v1_0/actions.js";
import { DynamicStringSchema } from "../../lib/module/protocol/v1_0/bindings.js";
import { createA2UIEngine } from "../../lib/module/protocol/v1_0/core.js";
import { A2UISurfaceContent } from "../../lib/module/react/A2UISurface.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const primaryId = "urn:test:primary";
const secondaryId = "urn:test:secondary";
const components = {
  Column: {
    schema: z.object({ children: A2UIChildListSchema }).strict(),
    presenter: ({ props, renderChild }) =>
      React.createElement(
        "Column",
        null,
        props.children.map(({ id, basePath }) => renderChild(id, basePath)),
      ),
  },
  Text: {
    schema: z.object({ text: DynamicStringSchema }).strict(),
    presenter: ({ props }) => React.createElement("Text", null, props.text),
  },
  Button: {
    schema: z.object({ action: ActionSchema }).strict(),
    presenter: ({ props, dispatch }) =>
      React.createElement("Button", { onPress: () => dispatch(props.action) }),
  },
};

function catalog(id, functions) {
  return { id, protocolVersion: "1.0", components, functions };
}

function format(prefix) {
  return {
    name: "format",
    args: z.object({ text: z.string().default("Guest") }).strict(),
    returnType: "string",
    execute: ({ text }) => `${prefix} ${text}`,
  };
}

function create(engine, fields) {
  engine.applyMessage({
    version: "1.0",
    createSurface: { surfaceId: "main", ...fields },
  });
}

async function mount(engine) {
  let view;
  await act(() => {
    view = TestRenderer.create(
      React.createElement(A2UISurfaceContent, {
        engine,
        surfaceId: "main",
        renderFallback: ({ code }) => React.createElement("Error", null, code),
      }),
    );
  });
  return view;
}

test("bindings and actions use explicit catalogs or the surface default", async () => {
  const messages = [];
  const engine = createA2UIEngine({
    catalogs: [
      catalog(primaryId, [format("Hello")]),
      catalog(secondaryId, [format("Welcome")]),
    ],
    onRendererMessage: (message) => messages.push(message),
  });
  const call = { "@call": "format", args: { text: { "@path": "/name" } } };
  create(engine, {
    catalogId: primaryId,
    dataModel: { name: "Ada" },
    components: [
      {
        id: "root",
        component: "Column",
        children: ["first", "second", "button"],
      },
      { id: "first", component: "Text", "@catalogId": secondaryId, text: call },
      {
        id: "second",
        component: "Text",
        text: { ...call, catalogId: secondaryId },
      },
      {
        id: "button",
        component: "Button",
        action: {
          event: {
            name: "submit",
            userMessage: { ...call, catalogId: secondaryId },
            context: {
              nested: { "@call": "format", args: { text: call } },
              defaulted: { "@call": "format" },
            },
          },
        },
      },
    ],
  });
  const view = await mount(engine);
  try {
    assert.deepEqual(
      view
        .toJSON()
        .children.slice(0, 2)
        .map(({ children }) => children[0]),
      ["Hello Ada", "Welcome Ada"],
    );
    await act(() =>
      engine.applyMessage({
        version: "1.0",
        updateDataModel: { surfaceId: "main", path: "/name", value: "Grace" },
      }),
    );
    assert.deepEqual(
      view
        .toJSON()
        .children.slice(0, 2)
        .map(({ children }) => children[0]),
      ["Hello Grace", "Welcome Grace"],
    );
    await act(() => view.root.findByType("Button").props.onPress());
    assert.equal(messages.length, 1);
    assert.equal(messages[0].action.userMessage, "Welcome Grace");
    assert.deepEqual(messages[0].action.context, {
      nested: "Hello Hello Grace",
      defaulted: "Hello Guest",
    });
    assert.deepEqual(engine.getErrors(), []);
  } finally {
    await act(() => view.unmount());
    engine.dispose();
  }
});

test("a gesture-only function runs only on press and agent-only functions never run from UI", async () => {
  const calls = [];
  const messages = [];
  const open = {
    name: "open",
    args: z.object({ label: z.string() }).strict(),
    returnType: "void",
    requiresUserActivation: true,
    execute: ({ label }) => {
      calls.push(label);
    },
  };
  const agentOnly = {
    ...open,
    name: "agentOnly",
    requiresUserActivation: false,
    allowedCallers: "agentOnly",
  };
  const engine = createA2UIEngine({
    catalogs: [catalog(primaryId, [open, agentOnly])],
    onRendererMessage: (message) => messages.push(message),
  });
  const openCall = { "@call": "open", args: { label: "details" } };
  create(engine, {
    catalogId: primaryId,
    components: [
      { id: "root", component: "Column", children: ["text", "open", "agent"] },
      { id: "text", component: "Text", text: openCall },
      { id: "open", component: "Button", action: { functionCall: openCall } },
      {
        id: "agent",
        component: "Button",
        action: {
          functionCall: {
            ...openCall,
            "@call": "agentOnly",
            args: { label: openCall },
          },
        },
      },
    ],
  });
  const view = await mount(engine);
  try {
    assert.deepEqual(calls, []);
    assert.equal(engine.getErrors().at(-1).code, "FUNCTION_ERROR");
    const [openButton, agentButton] = view.root.findAllByType("Button");
    await act(() => openButton.props.onPress());
    assert.deepEqual(calls, ["details"]);
    await act(() => agentButton.props.onPress());
    assert.deepEqual(calls, ["details"]);
    assert.equal(engine.getErrors().at(-1).code, "FUNCTION_ERROR");
    assert.deepEqual(messages, []);
  } finally {
    await act(() => view.unmount());
    engine.dispose();
  }
});

test("function errors cover missing catalogs, invalid arguments and invalid results", async () => {
  let executions = 0;
  const badResult = {
    ...format(""),
    name: "badResult",
    execute: () => {
      executions++;
      return 42;
    },
  };
  const engine = createA2UIEngine({
    catalogs: [catalog(primaryId, [format("Hello"), badResult])],
  });
  create(engine, {
    components: [
      {
        id: "root",
        component: "Column",
        "@catalogId": primaryId,
        children: ["missing", "unknown", "args", "result"],
      },
      {
        id: "missing",
        component: "Text",
        "@catalogId": primaryId,
        text: { "@call": "format" },
      },
      {
        id: "unknown",
        component: "Text",
        "@catalogId": primaryId,
        text: { "@call": "format", catalogId: "missing" },
      },
      {
        id: "args",
        component: "Text",
        "@catalogId": primaryId,
        text: {
          "@call": "badResult",
          catalogId: primaryId,
          args: { text: 42 },
        },
      },
      {
        id: "result",
        component: "Text",
        "@catalogId": primaryId,
        text: { "@call": "badResult", catalogId: primaryId },
      },
    ],
  });
  const view = await mount(engine);
  try {
    assert.equal(executions, 1);
    assert.deepEqual(
      engine.getErrors().map(({ code, componentId }) => [code, componentId]),
      ["missing", "unknown", "args", "result"].map((id) => [
        "FUNCTION_ERROR",
        id,
      ]),
    );
    assert.equal(view.root.findAllByType("Error").length, 4);
  } finally {
    await act(() => view.unmount());
    engine.dispose();
  }
});

test("a rejected Promise from a local implementation becomes a function error", async () => {
  const messages = [];
  const engine = createA2UIEngine({
    catalogs: [
      catalog(primaryId, [
        {
          ...format(""),
          execute: () => Promise.reject(new Error("Failed")),
        },
      ]),
    ],
    onRendererMessage: (message) => messages.push(message),
  });
  create(engine, {
    catalogId: primaryId,
    components: [
      {
        id: "root",
        component: "Button",
        action: {
          event: { name: "submit", userMessage: { "@call": "format" } },
        },
      },
    ],
  });
  const view = await mount(engine);
  try {
    await act(() => view.root.findByType("Button").props.onPress());
    assert.equal(engine.getErrors().at(-1).code, "FUNCTION_ERROR");
    assert.deepEqual(messages, []);
  } finally {
    await act(() => view.unmount());
    engine.dispose();
  }
});
