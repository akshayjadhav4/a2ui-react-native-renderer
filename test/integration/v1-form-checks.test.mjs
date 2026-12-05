import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { z } from "zod";

import { ActionSchema } from "../../lib/module/protocol/v1_0/actions.js";
import { DynamicStringSchema } from "../../lib/module/protocol/v1_0/bindings.js";
import { createA2UIEngine } from "../../lib/module/protocol/v1_0/core.js";
import { A2UISurfaceContent } from "../../lib/module/react/A2UISurface.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const catalog = {
  id: "urn:test:form",
  protocolVersion: "1.0",
  components: {
    Form: {
      checkable: true,
      schema: z
        .object({
          value: DynamicStringSchema,
          action: ActionSchema,
          checks: z.string(),
        })
        .strict(),
      presenter: ({ props, validation, dispatch }) => {
        const disabled = validation?.isValid === false;
        return React.createElement(
          "Form",
          { label: props.checks },
          React.createElement("Input", {
            value: props.value,
            onChangeText: props.setValue,
          }),
          ...(validation?.results ?? [])
            .filter(({ valid }) => !valid)
            .map(({ message, severity }, index) =>
              React.createElement(
                "Feedback",
                { key: index, severity },
                message,
              ),
            ),
          React.createElement("Submit", {
            disabled,
            onPress: () => {
              if (!disabled) dispatch(props.action);
            },
          }),
        );
      },
    },
    Label: {
      schema: z.object({}).strict(),
      presenter: () => null,
    },
  },
  functions: [
    {
      name: "required",
      args: z.object({ text: z.string() }).strict(),
      returnType: "boolean",
      execute: ({ text }) => text.length > 0,
    },
    {
      name: "lengthHint",
      args: z.object({ text: z.string() }).strict(),
      returnType: "validationResult",
      execute: ({ text }) =>
        text.length >= 3
          ? { valid: true }
          : {
              valid: false,
              severity: "warning",
              message: "Consider a longer name",
            },
    },
  ],
};

const form = {
  id: "root",
  component: "Form",
  checks: "Ordinary catalog property",
  value: { "@path": "/name" },
  action: {
    event: { name: "submit", context: { name: { "@path": "/name" } } },
  },
};
const text = { "@path": "/name" };
const rules = [
  {
    condition: { "@call": "required", args: { text } },
    message: "Name is required",
  },
  {
    condition: { "@call": "lengthHint", args: { text } },
    message: "Fallback hint",
  },
  { condition: { "@path": "/result" }, message: "Name needs review" },
];

async function withForm(checks, run) {
  const messages = [];
  const engine = createA2UIEngine({
    catalogs: [catalog],
    onRendererMessage: (message) => messages.push(message),
  });
  engine.applyMessage({
    version: "1.0",
    createSurface: {
      surfaceId: "main",
      catalogId: catalog.id,
      dataModel: { name: "", result: { valid: false, severity: "info" } },
      components: [{ ...form, "@checks": checks }],
    },
  });
  let view;
  try {
    await act(() => {
      view = TestRenderer.create(
        React.createElement(A2UISurfaceContent, { engine, surfaceId: "main" }),
      );
    });
    await run(view, engine, messages);
  } finally {
    await act(() => view?.unmount());
    engine.dispose();
  }
}

function feedback(view) {
  return view.root
    .findAllByType("Feedback")
    .map((node) => [node.props.severity, node.children[0]]);
}

test("editing reevaluates checks and only errors block submission in the form presenter", async () => {
  await withForm(rules, async (view, engine, messages) => {
    const submit = () => view.root.findByType("Submit").props;
    const edit = (value) =>
      act(() => view.root.findByType("Input").props.onChangeText(value));
    assert.equal(
      view.root.findByType("Form").props.label,
      "Ordinary catalog property",
    );
    assert.deepEqual(feedback(view), [
      ["error", "Name is required"],
      ["warning", "Consider a longer name"],
      ["info", "Name needs review"],
    ]);
    assert.equal(submit().disabled, true);
    await act(() => submit().onPress());
    assert.deepEqual(messages, []);

    await edit("Al");
    assert.deepEqual(feedback(view), [
      ["warning", "Consider a longer name"],
      ["info", "Name needs review"],
    ]);
    assert.equal(submit().disabled, false);
    await act(() => submit().onPress());
    assert.deepEqual(messages[0].action.context, { name: "Al" });

    await edit("Alice");
    assert.deepEqual(feedback(view), [["info", "Name needs review"]]);
    await act(() =>
      engine.applyMessage({
        version: "1.0",
        updateDataModel: {
          surfaceId: "main",
          path: "/result",
          value: { valid: false },
        },
      }),
    );
    assert.deepEqual(feedback(view), [["error", "Name needs review"]]);
    assert.equal(submit().disabled, true);
  });
});

test("a failed check keeps the form mounted and shows its fallback message", async () => {
  await withForm(
    [
      {
        condition: { "@call": "missing" },
        message: "Could not check the name",
      },
      { condition: { "@path": "/unknown" } },
    ],
    async (view, engine) => {
      assert.deepEqual(feedback(view), [
        ["error", "Could not check the name"],
        [
          "error",
          "A2UI check did not resolve to a boolean or validation result",
        ],
      ]);
      assert.equal(view.root.findByType("Input").props.value, "");
      assert.equal(view.root.findByType("Submit").props.disabled, true);
      const snapshot = engine.getSurface("main");

      for (const component of [
        { id: "root", component: "Label", "@checks": rules },
        { ...form, "@checks": [{ condition: { "@path": "/bad~2pointer" } }] },
        { ...form, "@checks": [{ condition: true }] },
      ]) {
        await act(() =>
          engine.applyMessage({
            version: "1.0",
            updateComponents: { surfaceId: "main", components: [component] },
          }),
        );
        assert.equal(engine.getSurface("main"), snapshot);
      }
      await act(() =>
        engine.applyMessage({
          version: "1.0",
          updateComponents: { surfaceId: "main", components: [form] },
        }),
      );
      assert.deepEqual(feedback(view), []);
      assert.equal(view.root.findByType("Submit").props.disabled, false);
    },
  );
});
