import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { z } from "zod";
import {
  A2UIChildListSchema,
  A2UIDataBindingSchema,
  A2UIDynamicBooleanSchema,
  A2UISurface,
  createA2UIEngine,
  defineA2UICatalog,
} from "a2ui-react-native-renderer";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const cases = [
  [true, true],
  [false, false],
  [{ valid: true }, true],
  [{ valid: false }, false],
  ["TrUe", true],
  ["FALSE", false],
  ["hello", false],
  ["", false],
  [0, false],
  [2, true],
  [-1, true],
  [null, false],
  [{}, false],
  [[], false],
  [undefined, false],
];

async function withBooleanSurface(functions, components, dataModel, run) {
  const messages = [];
  const catalog = defineA2UICatalog({
    id: "example.com:booleans",
    components: {
      List: {
        schema: z.object({ children: A2UIChildListSchema }),
        presenter: ({ props, renderChild }) =>
          React.createElement(
            React.Fragment,
            null,
            props.children.map(({ id, basePath }) => renderChild(id, basePath)),
          ),
      },
      Toggle: {
        schema: z.object({ value: A2UIDynamicBooleanSchema }),
        presenter: ({ props }) => React.createElement("Toggle", props),
      },
    },
    functions,
  });
  const engine = createA2UIEngine({
    catalogs: [catalog],
    onRendererMessage: (message) => {
      messages.push(message);
    },
  });
  let view;
  try {
    engine.applyMessage({
      version: "1.0",
      createSurface: {
        surfaceId: "main",
        catalogId: catalog.id,
        dataModel,
        components: [
          {
            id: "root",
            component: "List",
            children: components.map((c) => c.id),
          },
          ...components,
        ],
      },
    });
    await act(() => {
      view = TestRenderer.create(
        React.createElement(A2UISurface, {
          engine,
          surfaceId: "main",
          renderFallback: ({ code }) =>
            React.createElement("Fallback", { code }),
        }),
      );
    });
    await run({ view, engine, messages });
  } finally {
    if (view) await act(() => view.unmount());
    engine.dispose();
  }
}

test("1.0 coerces bound DynamicBoolean values using the protocol table", async () => {
  const values = Object.fromEntries(
    cases.flatMap(([value], index) =>
      value === undefined ? [] : [[`v${index}`, value]],
    ),
  );
  await withBooleanSurface(
    [],
    cases.map((_, index) => ({
      id: `toggle${index}`,
      component: "Toggle",
      value: { "@path": `/values/v${index}` },
    })),
    { values },
    async ({ view, engine }) => {
      assert.deepEqual(
        view.root.findAllByType("Toggle").map((node) => node.props.value),
        cases.map(([, expected]) => expected),
      );
      const toggle = view.root.findAllByType("Toggle")[0];
      await act(() => toggle.props.setValue(false));
      assert.equal(engine.getSurface("main").dataModel.values.v0, false);
      await act(() => toggle.props.setValue("true"));
      assert.equal(engine.getSurface("main").dataModel.values.v0, false);
      assert.equal(engine.getErrors().at(-1).code, "BINDING_ERROR");
    },
  );
});

test("1.0 coerces validation function results before boolean prop validation", async () => {
  await withBooleanSurface(
    [
      {
        name: "validate",
        args: z.object({}),
        returnType: "validationResult",
        execute: () => ({ valid: false }),
      },
    ],
    [{ id: "toggle", component: "Toggle", value: { "@call": "validate" } }],
    {},
    async ({ view, engine }) => {
      assert.equal(view.root.findByType("Toggle").props.value, false);
      assert.deepEqual(engine.getErrors(), []);
    },
  );
});

test("1.0 coerces nested DynamicBoolean arguments before local and remote invocation", async () => {
  const received = [];
  const args = z.object({
    flag: A2UIDynamicBooleanSchema,
    nested: z.object({ flags: z.array(A2UIDynamicBooleanSchema) }),
  });
  const argument = {
    flag: { "@call": "validate" },
    nested: { flags: [{ "@path": "/truth" }, { "@path": "/missing" }] },
  };
  await withBooleanSurface(
    [
      {
        name: "validate",
        args: z.object({}),
        returnType: "validationResult",
        execute: () => ({ valid: false }),
      },
      {
        name: "local",
        args,
        returnType: "boolean",
        execute: (value) => {
          received.push(value);
          return value.flag;
        },
      },
      { name: "remote", args, returnType: "boolean" },
    ],
    [
      {
        id: "local",
        component: "Toggle",
        value: { "@call": "local", args: argument },
      },
      {
        id: "remote",
        component: "Toggle",
        value: { "@call": "remote", args: argument },
      },
    ],
    { truth: "TRUE" },
    async ({ view, engine, messages }) => {
      const expected = { flag: false, nested: { flags: [true, false] } };
      assert.deepEqual(received, [expected]);
      const requests = messages.filter((m) => "callAgentFunction" in m);
      assert.equal(requests.length, 1);
      assert.deepEqual(
        requests[0].callAgentFunction.callFunction.args,
        expected,
      );
      await act(() =>
        engine.applyMessage({
          version: "1.0",
          agentFunctionResponse: {
            functionCallId: requests[0].callAgentFunction.functionCallId,
            value: true,
          },
        }),
      );
      assert.deepEqual(
        view.root.findAllByType("Toggle").map((node) => node.props.value),
        [false, true],
      );
      assert.deepEqual(engine.getErrors(), []);
    },
  );
});

test("1.0 rejects invalid literal boolean arguments before executing the function", async () => {
  for (const flag of [
    A2UIDynamicBooleanSchema,
    z.union([z.boolean(), A2UIDataBindingSchema]),
  ]) {
    let calls = 0;
    await withBooleanSurface(
      [
        {
          name: "check",
          args: z.object({ flag }),
          returnType: "boolean",
          execute: () => {
            calls++;
            return true;
          },
        },
      ],
      [
        {
          id: "toggle",
          component: "Toggle",
          value: { "@call": "check", args: { flag: "true" } },
        },
      ],
      {},
      async ({ engine, view }) => {
        assert.equal(calls, 0);
        assert.equal(
          view.root.findByType("Fallback").props.code,
          "FUNCTION_ERROR",
        );
        assert.equal(engine.getErrors().at(-1).code, "FUNCTION_ERROR");
      },
    );
  }
});

test("1.0 boolean argument preparation preserves bindings to whole objects", async () => {
  const received = [];
  await withBooleanSurface(
    [
      {
        name: "read",
        args: z.object({
          options: z.object({ flag: A2UIDynamicBooleanSchema }),
        }),
        returnType: "boolean",
        execute: (args) => {
          received.push(args);
          return args.options.flag;
        },
      },
    ],
    [
      {
        id: "toggle",
        component: "Toggle",
        value: { "@call": "read", args: { options: { "@path": "/options" } } },
      },
    ],
    { options: { flag: "true" } },
    async ({ engine, view }) => {
      assert.deepEqual(received, [{ options: { flag: true } }]);
      assert.equal(view.root.findByType("Toggle").props.value, true);
      assert.deepEqual(engine.getErrors(), []);
    },
  );
});

test("oversized boolean function arguments reject before element validation", async () => {
  let elements = 0;
  let calls = 0;
  const flag = A2UIDynamicBooleanSchema.refine(() => {
    elements++;
    return true;
  });
  await withBooleanSurface(
    [
      {
        name: "read",
        args: z.object({ flags: z.array(flag).max(1) }),
        returnType: "boolean",
        execute: () => {
          calls++;
          return true;
        },
      },
    ],
    [
      {
        id: "toggle",
        component: "Toggle",
        value: { "@call": "read", args: { flags: [true, false] } },
      },
    ],
    {},
    async ({ engine }) => {
      assert.equal(elements, 0);
      assert.equal(calls, 0);
      assert.equal(engine.getErrors().at(-1).code, "FUNCTION_ERROR");
    },
  );
});
