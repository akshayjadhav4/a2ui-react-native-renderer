import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { z } from "zod";
import {
  A2UISurface,
  createA2UIEngine,
  defineA2UICatalog,
} from "a2ui-react-native-renderer";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function withRemoteLabel(run) {
  const messages = [];
  const catalog = defineA2UICatalog({
    id: "example.com:accessibility",
    components: {
      Button: {
        schema: z.object({ title: z.string() }),
        presenter: ({ props, accessibility }) =>
          React.createElement("NativeButton", {
            title: props.title,
            label: accessibility?.label ?? props.title,
            description: accessibility?.description,
            hidden: accessibility?.hidden,
            live: accessibility?.live,
          }),
      },
    },
    functions: [
      {
        name: "label",
        args: z.object({ name: z.string() }),
        returnType: "string",
      },
    ],
  });
  const engine = createA2UIEngine({
    catalogs: [catalog],
    onRendererMessage: (message) => {
      messages.push(message);
    },
  });
  const component = {
    id: "root",
    component: "Button",
    title: "Visible title",
    "@accessibility": {
      label: { "@call": "label", args: { name: { "@path": "/name" } } },
      description: "Help text",
      hidden: false,
      live: "polite",
    },
  };
  const create = () =>
    engine.applyMessage({
      version: "1.0",
      createSurface: {
        surfaceId: "main",
        catalogId: catalog.id,
        dataModel: { name: "Ada" },
        components: [component],
      },
    });
  let view;
  try {
    create();
    await act(() => {
      view = TestRenderer.create(
        React.createElement(A2UISurface, { engine, surfaceId: "main" }),
      );
    });
    await run({
      engine,
      view,
      messages,
      component,
      create,
      calls: () =>
        messages
          .filter((m) => "callAgentFunction" in m)
          .map((m) => m.callAgentFunction),
      props: () => view.root.findByType("NativeButton").props,
      reply: (call, value) =>
        act(() =>
          engine.applyMessage({
            version: "1.0",
            agentFunctionResponse: {
              functionCallId: call.functionCallId,
              ...value,
            },
          }),
        ),
    });
  } finally {
    if (view) await act(() => view.unmount());
    engine.dispose();
  }
}

test("accessibility RPC keeps the control mounted and refreshes labels after replies and data edits", async () => {
  await withRemoteLabel(async ({ engine, props, calls, reply }) => {
    assert.equal(calls().length, 1);
    assert.deepEqual(calls()[0].callFunction.args, { name: "Ada" });
    assert.equal(props().label, "Visible title");
    assert.equal(props().description, "Help text");
    assert.equal(props().hidden, false);
    assert.equal(props().live, "polite");
    await reply(calls()[0], { value: "Remote Ada" });
    assert.equal(props().label, "Remote Ada");
    await act(() =>
      engine.applyMessage({
        version: "1.0",
        updateDataModel: { surfaceId: "main", path: "/name", value: "Grace" },
      }),
    );
    assert.equal(calls().length, 2);
    assert.deepEqual(calls()[1].callFunction.args, { name: "Grace" });
    assert.equal(props().label, "Visible title");
    await reply(calls()[1], { value: "Remote Grace" });
    assert.equal(props().label, "Remote Grace");
    assert.deepEqual(engine.getErrors(), []);
  });
});

test("accessibility RPC retires responses after dependency changes, replacement and deletion", async () => {
  await withRemoteLabel(
    async ({ engine, view, props, calls, reply, component }) => {
      assert.equal(calls().length, 1);
      const old = calls()[0];
      await act(() =>
        engine.applyMessage({
          version: "1.0",
          updateDataModel: { surfaceId: "main", path: "/name", value: "Grace" },
        }),
      );
      assert.equal(calls().length, 2);
      await reply(old, { value: "Stale Ada" });
      assert.equal(props().label, "Visible title");
      const pending = calls()[1];
      await act(() =>
        engine.applyMessage({
          version: "1.0",
          updateComponents: {
            surfaceId: "main",
            components: [{ ...component, title: "Replacement title" }],
          },
        }),
      );
      assert.equal(calls().length, 3);
      await reply(pending, { value: "Replaced component" });
      assert.equal(props().label, "Replacement title");
      await act(() =>
        engine.applyMessage({
          version: "1.0",
          deleteSurface: { surfaceId: "main" },
        }),
      );
      await reply(calls()[2], { value: "Deleted surface" });
      assert.equal(view.toJSON(), null);
      assert.equal(engine.getSurface("main"), undefined);
      assert.deepEqual(engine.getErrors(), []);
    },
  );
});

test("accessibility RPC failures preserve other metadata and do not retry on unrelated updates", async () => {
  await withRemoteLabel(async ({ engine, props, calls, reply }) => {
    assert.equal(calls().length, 1);
    await reply(calls()[0], {
      error: { code: "EXECUTION_ERROR", message: "Unavailable" },
    });
    assert.equal(props().label, "Visible title");
    assert.equal(props().description, "Help text");
    assert.equal(props().live, "polite");
    await act(() =>
      engine.applyMessage({
        version: "1.0",
        updateDataModel: { surfaceId: "main", path: "/unrelated", value: true },
      }),
    );
    assert.equal(calls().length, 1);
    assert.equal(props().title, "Visible title");
  });
});

test("accessibility fields share pending calls and apply description and hidden results", async () => {
  await withRemoteLabel(async ({ engine, component, props, calls, reply }) => {
    const expression = component["@accessibility"].label;
    await act(() =>
      engine.applyMessage({
        version: "1.0",
        updateComponents: {
          surfaceId: "main",
          components: [
            {
              ...component,
              "@accessibility": {
                label: expression,
                description: expression,
                hidden: expression,
              },
            },
          ],
        },
      }),
    );
    assert.equal(calls().length, 2);
    await reply(calls()[1], { value: "true" });
    assert.equal(props().label, "true");
    assert.equal(props().description, "true");
    assert.equal(props().hidden, true);
    assert.equal(calls().length, 2);
    assert.deepEqual(engine.getErrors(), []);
  });
});
