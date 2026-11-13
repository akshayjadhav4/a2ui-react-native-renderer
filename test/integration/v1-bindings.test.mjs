import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { z } from "zod";

import {
  A2UIChildListSchema,
  defineA2UICatalog,
} from "../../lib/module/index.js";
import { createA2UIV1Engine } from "../../lib/module/protocol/v1_0/core.js";
import {
  A2UIV1DynamicStringSchema,
  A2UIV1DynamicValueSchema,
} from "../../lib/module/protocol/v1_0/bindings.js";
import { A2UISurfaceContent } from "../../lib/module/react/A2UISurface.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const catalog = defineA2UICatalog({
  id: "urn:test:bindings",
  components: {
    List: {
      schema: z.object({
        children: A2UIChildListSchema,
        index: A2UIV1DynamicValueSchema.optional(),
      }),
      presenter: ({ props, renderChild }) =>
        React.createElement(
          "List",
          { index: props.index },
          props.children.map(({ id, basePath }) => renderChild(id, basePath)),
        ),
    },
    Field: {
      schema: z.object({
        value: A2UIV1DynamicStringSchema,
        config: A2UIV1DynamicValueSchema.optional(),
      }),
      presenter: ({ props }) =>
        React.createElement("NativeInput", {
          value: props.value,
          onChangeText: props.setValue,
          config: props.config,
        }),
    },
  },
});

test("1.0 evaluates @index within the closest collection and resolves the offset reactively", async () => {
  const engine = createA2UIV1Engine({ catalogs: [catalog] });
  const call = { "@call": "@index" };
  engine.applyMessage({
    version: "1.0",
    createSurface: {
      surfaceId: "main",
      catalogId: catalog.id,
      dataModel: {
        groups: [
          { items: [{ offset: 5 }, { offset: 5 }] },
          { items: [{ offset: 2 }] },
        ],
      },
      components: [
        {
          id: "root",
          component: "List",
          children: { componentId: "group", path: "/groups" },
        },
        {
          id: "group",
          component: "List",
          index: call,
          children: { componentId: "item", path: "items" },
        },
        { id: "item", component: "List", children: ["leaf"] },
        {
          id: "leaf",
          component: "Field",
          value: "Literal",
          config: {
            index: call,
            offsetIndex: { ...call, args: { offset: { "@path": "offset" } } },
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
    const fields = () =>
      view.root.findAllByType("NativeInput").map((input) => input.props.config);
    assert.deepEqual(
      view.root
        .findAllByType("List")
        .map((list) => list.props.index)
        .filter((index) => index !== undefined),
      [0, 1],
    );
    assert.deepEqual(fields(), [
      { index: 0, offsetIndex: 5 },
      { index: 1, offsetIndex: 6 },
      { index: 0, offsetIndex: 2 },
    ]);
    await act(() =>
      engine.applyMessage({
        version: "1.0",
        updateDataModel: {
          surfaceId: "main",
          path: "/groups/0/items/1/offset",
          value: 9,
        },
      }),
    );
    assert.deepEqual(fields()[1], { index: 1, offsetIndex: 10 });
    assert.deepEqual(engine.getErrors(), []);
  } finally {
    await act(() => view?.unmount());
    engine.dispose();
  }
});

test("1.0 rejects @index outside a collection and validates offset syntax", async () => {
  const engine = createA2UIV1Engine({ catalogs: [catalog] });
  engine.applyMessage({
    version: "1.0",
    createSurface: {
      surfaceId: "main",
      catalogId: catalog.id,
      components: [
        {
          id: "root",
          component: "Field",
          value: "Literal",
          config: { "@call": "@index" },
        },
      ],
    },
  });
  const accepted = engine.getSurface("main");
  assert.ok(accepted);
  let view;
  try {
    await act(() => {
      view = TestRenderer.create(
        React.createElement(A2UISurfaceContent, {
          engine,
          surfaceId: "main",
          diagnostics: "production",
          renderFallback: () => React.createElement("Fallback"),
        }),
      );
    });
    assert.equal(view.toJSON().type, "Fallback");
    assert.equal(engine.getErrors().at(-1).code, "FUNCTION_ERROR");
    await act(() =>
      engine.applyMessage({
        version: "1.0",
        updateComponents: {
          surfaceId: "main",
          components: [
            {
              id: "root",
              component: "Field",
              value: "Literal",
              config: { "@call": "@index", args: { offset: "1" } },
            },
          ],
        },
      }),
    );
    assert.equal(engine.getSurface("main"), accepted);
  } finally {
    await act(() => view?.unmount());
    engine.dispose();
  }
});

test("1.0 template inputs read and edit the matching item and observe agent updates", async () => {
  const engine = createA2UIV1Engine({ catalogs: [catalog] });
  const original = {
    id: "field",
    component: "Field",
    value: { "@path": "name" },
  };
  engine.applyMessage({
    version: "1.0",
    createSurface: {
      surfaceId: "main",
      catalogId: catalog.id,
      dataModel: { people: [{ name: "Ada" }, { name: "Grace" }] },
      components: [
        {
          id: "root",
          component: "List",
          children: { componentId: "field", path: "/people" },
        },
        original,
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
    const inputs = () => view.root.findAllByType("NativeInput");
    assert.deepEqual(
      inputs().map((input) => input.props.value),
      ["Ada", "Grace"],
    );
    const firstSetter = inputs()[0].props.onChangeText;
    await act(() => firstSetter("Updated"));
    assert.deepEqual(engine.getSurface("main").dataModel.people, [
      { name: "Updated" },
      { name: "Grace" },
    ]);
    assert.equal(inputs()[0].props.onChangeText, firstSetter);
    await act(() =>
      engine.applyMessage({
        version: "1.0",
        updateDataModel: {
          surfaceId: "main",
          path: "/people/1/name",
          value: "Hopper",
        },
      }),
    );
    assert.equal(inputs()[1].props.value, "Hopper");
    await act(() =>
      engine.applyMessage({
        version: "1.0",
        updateComponents: {
          surfaceId: "main",
          components: [{ ...original, value: "Literal" }],
        },
      }),
    );
    assert.equal(inputs()[0].props.onChangeText, undefined);
    await act(() => firstSetter("Stale"));
    assert.equal(engine.getSurface("main").dataModel.people[0].name, "Updated");
  } finally {
    await act(() => view?.unmount());
    engine.dispose();
  }
});

test("1.0 preserves literal path and call keys and decodes escaped keys once", async () => {
  const engine = createA2UIV1Engine({ catalogs: [catalog] });
  const send = (config) =>
    engine.applyMessage({
      version: "1.0",
      updateComponents: {
        surfaceId: "main",
        components: [
          { id: "root", component: "Field", value: "Title", config },
        ],
      },
    });
  engine.applyMessage({
    version: "1.0",
    createSurface: {
      surfaceId: "main",
      catalogId: catalog.id,
      dataModel: { text: "Bound", literal: { "@@key": 1 } },
    },
  });
  send({
    path: "ordinary",
    nested: [
      {
        call: "ordinary",
        "@@path": "literal",
        "@@@key": true,
        bound: { "@path": "/text" },
        data: { "@path": "/literal" },
      },
    ],
  });
  let view;
  try {
    await act(() => {
      view = TestRenderer.create(
        React.createElement(A2UISurfaceContent, { engine, surfaceId: "main" }),
      );
    });
    assert.deepEqual(view.root.findByType("NativeInput").props.config, {
      path: "ordinary",
      nested: [
        {
          call: "ordinary",
          "@path": "literal",
          "@@key": true,
          bound: "Bound",
          data: { "@@key": 1 },
        },
      ],
    });
    const accepted = engine.getSurface("main");
    for (const invalid of [
      { nested: [{ "@unknown": true }] },
      { "@path": "/bad~2" },
      { "@path": "/text", extra: true },
    ]) {
      await act(() => send(invalid));
      assert.equal(engine.getSurface("main"), accepted);
    }
  } finally {
    await act(() => view?.unmount());
    engine.dispose();
  }
});
