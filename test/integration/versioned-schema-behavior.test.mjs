import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { z } from "zod";
import * as current from "a2ui-react-native-renderer";
import * as previous from "a2ui-react-native-renderer/v0_9";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function withProps(
  api,
  version,
  schema,
  values,
  dataModel,
  run,
  functions = [],
) {
  const catalog = api.defineA2UICatalog({
    id: "example.com:schema",
    components: {
      Field: {
        schema,
        presenter: ({ props }) => React.createElement("Field", props),
      },
    },
    functions,
  });
  const engine = api.createA2UIEngine({ catalogs: [catalog] });
  const update = (props) =>
    act(() =>
      engine.applyMessage({
        version,
        updateComponents: {
          surfaceId: "main",
          components: [{ id: "root", component: "Field", ...props }],
        },
      }),
    );
  let view;
  try {
    engine.applyMessages([
      { version, createSurface: { surfaceId: "main", catalogId: catalog.id } },
      { version, updateDataModel: { surfaceId: "main", value: dataModel } },
    ]);
    await update(values);
    await act(() => {
      view = TestRenderer.create(
        React.createElement(api.A2UISurface, {
          engine,
          surfaceId: "main",
          renderFallback: ({ code }) =>
            React.createElement("Fallback", { code }),
        }),
      );
    });
    await run({
      engine,
      view,
      update,
      props: () => view.root.findByType("Field").props,
    });
  } finally {
    if (view) await act(() => view.unmount());
    engine.dispose();
  }
}

const tone = z.union([
  z.enum(["normal", "muted"]),
  current.A2UIDataBindingSchema,
]);

test("1.0 custom unions resolve nested bindings, validate setters and accept function branches", async () => {
  const functions = [
    {
      name: "tone",
      args: z.object({}),
      returnType: "string",
      execute: () => "muted",
    },
  ];
  const withCall = z.union([
    z.enum(["normal", "muted"]),
    current.A2UIDataBindingSchema,
    z.object({ "@call": z.literal("tone") }),
  ]);
  const schema = z.object({
    tone: withCall,
    nested: z.object({ tone: tone.optional() }),
    rows: z.array(z.object({ tone })),
  });
  const values = {
    tone: { "@path": "/tone" },
    nested: { tone: { "@path": "/tone" } },
    rows: [{ tone: { "@path": "/tone" } }],
  };
  await withProps(
    current,
    "1.0",
    schema,
    values,
    { tone: "muted" },
    async ({ engine, props, update }) => {
      assert.equal(props().tone, "muted");
      assert.equal(props().nested.tone, "muted");
      assert.equal(props().rows[0].tone, "muted");
      await act(() => props().nested.setTone("normal"));
      assert.equal(props().tone, "normal");
      await act(() => props().rows[0].setTone("invalid"));
      assert.equal(engine.getSurface("main").dataModel.tone, "normal");
      assert.equal(engine.getErrors().at(-1).code, "BINDING_ERROR");
      await update({ ...values, tone: { "@call": "tone" } });
      assert.equal(props().tone, "muted");
      assert.equal(props().setTone, undefined);
    },
    functions,
  );
});

test("1.0 ordinary checks fields resolve bindings and reject invalid pointers before accepting updates", async () => {
  const schema = z.object({
    checks: current.A2UIDynamicStringSchema,
    nested: z.object({ checks: current.A2UIDynamicStringSchema }),
  });
  const values = {
    checks: { "@path": "/text" },
    nested: { checks: { "@path": "/text" } },
  };
  await withProps(
    current,
    "1.0",
    schema,
    values,
    { text: "Initial" },
    async ({ engine, props, update }) => {
      assert.equal(props().checks, "Initial");
      assert.equal(props().nested.checks, "Initial");
      await act(() => props().setChecks("Updated"));
      assert.equal(props().nested.checks, "Updated");
      await act(() => props().nested.setChecks("Nested"));
      assert.equal(engine.getSurface("main").dataModel.text, "Nested");
      const accepted = engine.getSurface("main");
      await update({ ...values, checks: { "@path": "/bad~2" } });
      assert.equal(engine.getSurface("main"), accepted);
      assert.equal(engine.getErrors().at(-1).code, "BINDING_ERROR");
    },
  );
});

test("1.0 custom union pointers are checked at ingestion and enum constraints apply to resolved reads", async () => {
  await withProps(
    current,
    "1.0",
    z.object({ tone }),
    { tone: { "@path": "/tone" } },
    { tone: "muted" },
    async ({ engine, view, update }) => {
      const accepted = engine.getSurface("main");
      await update({ tone: { "@path": "/bad~2" } });
      assert.equal(engine.getSurface("main"), accepted);
      await act(() =>
        engine.applyMessage({
          version: "1.0",
          updateDataModel: {
            surfaceId: "main",
            path: "/tone",
            value: "invalid",
          },
        }),
      );
      assert.equal(
        view.root.findByType("Fallback").props.code,
        "BINDING_ERROR",
      );
    },
  );
});

test("1.0 keeps ordinary path and call alternatives as literal properties", async () => {
  const schema = z.object({
    pathValue: z.union([z.string(), z.object({ path: z.string() })]),
    callValue: z.union([z.string(), z.object({ call: z.string() })]),
  });
  const values = {
    pathValue: { path: "/bad~2" },
    callValue: { call: "ordinary" },
  };
  await withProps(
    current,
    "1.0",
    schema,
    values,
    {},
    async ({ props, engine }) => {
      assert.deepEqual(props().pathValue, values.pathValue);
      assert.deepEqual(props().callValue, values.callValue);
      assert.equal(props().setPathValue, undefined);
      assert.deepEqual(engine.getErrors(), []);
    },
  );
});

test("1.0 rejects generated setter collisions for custom unions and ordinary checks", () => {
  for (const schema of [
    z.object({ tone, setTone: z.string() }),
    z.object({
      checks: current.A2UIDynamicStringSchema,
      setChecks: z.string(),
    }),
  ]) {
    assert.throws(
      () => current.defineA2UIComponent({ schema, presenter: () => null }),
      /conflicts/,
    );
  }
});

for (const version of ["v0.9", "v0.9.1"]) {
  test(`${version} retains custom union, checks and strict boolean behavior`, async () => {
    const schema = z.object({
      tone: z.union([
        z.enum(["normal", "muted"]),
        previous.A2UIDataBindingSchema,
      ]),
      checks: previous.A2UIDynamicStringSchema,
      enabled: previous.A2UIDynamicBooleanSchema,
    });
    const values = {
      tone: { path: "/tone" },
      checks: { path: "/text" },
      enabled: true,
    };
    await withProps(
      previous,
      version,
      schema,
      values,
      { tone: "muted", text: "Text", enabled: "true" },
      async ({ props, engine, view, update }) => {
        assert.equal(props().tone, "muted");
        await act(() => props().setTone("normal"));
        assert.equal(engine.getSurface("main").dataModel.tone, "normal");
        assert.deepEqual(props().checks, values.checks);
        assert.equal(props().setChecks, undefined);
        await update({ ...values, enabled: { path: "/enabled" } });
        assert.equal(
          view.root.findByType("Fallback").props.code,
          "BINDING_ERROR",
        );
      },
    );
  });
}
