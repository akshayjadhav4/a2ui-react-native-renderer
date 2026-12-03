import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { z } from "zod";
import * as root from "a2ui-react-native-renderer";
import * as current from "a2ui-react-native-renderer/v1";
import * as legacy from "a2ui-react-native-renderer/v0_9";
import { exportA2UIV1CatalogSchema } from "a2ui-react-native-renderer/catalog-schema";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function makeCatalog() {
  return root.defineA2UICatalog({
    id: "urn:public:catalog",
    components: {
      Input: {
        schema: z.object({
          value: root.A2UIDynamicStringSchema,
          action: root.A2UIActionSchema,
        }),
        presenter: ({ props, dispatch }) => {
          const surface = root.useA2UISurface("main");
          const ids = root.useA2UISurfaceIds();
          return React.createElement("Input", {
            value: props.value,
            onChange: props.setValue,
            onPress: () => dispatch(props.action),
            version: surface.version,
            ids,
          });
        },
      },
    },
  });
}
function initial(catalog) {
  return {
    version: "1.0",
    createSurface: {
      surfaceId: "main",
      components: [
        {
          id: "root",
          "@catalogId": catalog.id,
          component: "Input",
          value: { "@path": "/name" },
          action: {
            event: { name: "submit", context: { name: { "@path": "/name" } } },
          },
        },
      ],
      dataModel: { name: "Ada" },
    },
  };
}

test("root and /v1 expose identical values while /v0_9 retains legacy helpers", () => {
  assert.deepEqual(Object.keys(root), Object.keys(current));
  for (const key of Object.keys(root))
    assert.equal(root[key], current[key], key);
  assert.notEqual(root.createA2UIEngine, legacy.createA2UIEngine);
  assert.equal(
    root.A2UIDataBindingSchema.safeParse({ "@path": "/name" }).success,
    true,
  );
  assert.equal(
    root.A2UIDataBindingSchema.safeParse({ path: "/name" }).success,
    false,
  );
  assert.equal(
    legacy.A2UIDataBindingSchema.safeParse({ path: "/name" }).success,
    true,
  );
});

test("public 1.0 provider, hooks, field setter and action share the real engine", async () => {
  const catalog = makeCatalog();
  const messages = [];
  const engine = root.createA2UIEngine({
    catalogs: [catalog],
    onRendererMessage: (message) => {
      messages.push(message);
    },
  });
  let view;
  try {
    engine.applyMessages([initial(catalog)]);
    await act(() => {
      view = TestRenderer.create(
        React.createElement(root.A2UISurface, { engine, surfaceId: "main" }),
      );
    });
    const input = () => view.root.findByType("Input");
    assert.equal(input().props.version, "1.0");
    assert.deepEqual(input().props.ids, ["main"]);
    await act(() => input().props.onChange("Grace"));
    assert.equal(input().props.value, "Grace");
    await act(() => input().props.onPress());
    assert.equal(messages[0].action.context.name, "Grace");
    assert.equal(messages[0].version, "1.0");
    assert.equal(engine.getSurface("main").catalogId, undefined);
    assert.equal(
      engine.getSurface("main").components.root.catalogId,
      catalog.id,
    );
  } finally {
    await act(() => view?.unmount());
    engine.dispose();
  }
});

test("public 1.0 convenience renderer processes appended messages and observes new surfaces", async () => {
  const catalog = makeCatalog();
  const catalogs = [catalog];
  const messages = [initial(catalog)];
  let view;
  try {
    await act(() => {
      view = TestRenderer.create(
        React.createElement(root.A2UIRenderer, { catalogs, messages }),
      );
    });
    assert.equal(view.root.findByType("Input").props.value, "Ada");
    await act(() =>
      view.update(
        React.createElement(root.A2UIRenderer, {
          catalogs,
          messages: [
            ...messages,
            {
              version: "1.0",
              updateDataModel: {
                surfaceId: "main",
                path: "/name",
                value: "Grace",
              },
            },
          ],
        }),
      ),
    );
    assert.equal(view.root.findByType("Input").props.value, "Grace");
  } finally {
    await act(() => view?.unmount());
  }
});

test("public 1.0 hook survives Strict Mode, updates callbacks and disposes owned work", async () => {
  const catalog = makeCatalog();
  const catalogs = [catalog];
  let engine;
  const first = [],
    second = [];
  function Owner({ errors }) {
    engine = root.useA2UIEngine({
      catalogs,
      onError: (error) => errors.push(error),
      onRendererMessage: (message) => errors.push(message),
    });
    return React.createElement(root.A2UISurface, { engine, surfaceId: "main" });
  }
  let view;
  await act(() => {
    view = TestRenderer.create(
      React.createElement(
        React.StrictMode,
        null,
        React.createElement(Owner, { errors: first }),
      ),
    );
  });
  const original = engine;
  await act(() => engine.applyMessage(initial(catalog)));
  await act(() =>
    view.update(
      React.createElement(
        React.StrictMode,
        null,
        React.createElement(Owner, { errors: second }),
      ),
    ),
  );
  assert.equal(engine, original);
  await act(() => engine.applyMessage({ version: "v0.9" }));
  assert.equal(first.length, 0);
  assert.equal(second.length, 1);
  await act(() => view.root.findByType("Input").props.onPress());
  assert.equal(second[1].action.name, "submit");
  assert.equal(first.length, 0);
  await act(() => view.unmount());
  engine.applyMessage(initial(catalog));
  assert.equal(engine.getSurface("main"), undefined);
});

test("public 1.0 batches recover per message and reject an oversized batch atomically", () => {
  const catalog = makeCatalog();
  const engine = root.createA2UIEngine({
    catalogs: [catalog],
    limits: { maxMessagesPerBatch: 2 },
  });
  let calls = 0;
  const unsubscribe = engine.subscribe(() => calls++);
  try {
    engine.applyMessages([{ version: "v0.9" }, initial(catalog)]);
    assert.equal(engine.getErrors()[0].code, "UNSUPPORTED_VERSION");
    assert.equal(engine.getSurface("main").dataModel.name, "Ada");
    const accepted = engine.getSurface("main");
    const ids = engine.getSnapshot().surfaceIds;
    const update = {
      version: "1.0",
      updateDataModel: { surfaceId: "main", path: "/name", value: "Grace" },
    };
    engine.applyMessages([update, update, update]);
    assert.equal(engine.getSurface("main"), accepted);
    assert.equal(engine.getErrors().at(-1).code, "RESOURCE_LIMIT_EXCEEDED");
    engine.applyMessage(update);
    assert.equal(engine.getSnapshot().surfaceIds, ids);
    assert.ok(calls >= 4);
    const count = calls;
    unsubscribe();
    engine.applyMessage(update);
    assert.equal(calls, count);
  } finally {
    engine.dispose();
  }
});

test("public 1.0 catalog authoring preserves caller, placement and typed dynamic metadata", () => {
  const fn = root.defineA2UIFunction({
    name: "remote",
    args: z.object({ value: z.string() }),
    returnType: "string",
  });
  const catalog = root.defineA2UICatalog({
    id: "urn:public:catalog",
    functions: [fn],
    components: {
      Input: {
        schema: z.object({
          value: root.A2UIDynamicBooleanSchema,
          options: root.A2UIDynamicStringListSchema,
        }),
        presenter: () => null,
        allowedParents: ["Surface"],
        checkable: true,
      },
    },
  });
  const exported = exportA2UIV1CatalogSchema(catalog);
  assert.equal(exported.protocolVersion, "1.0");
  assert.deepEqual(exported.components.Input.allowedParents, ["Surface"]);
  assert.equal(exported.functions.remote.returnType, "string");
  assert.equal(
    exported.components.Input.properties.value.$ref,
    "common_types.json#/$defs/DynamicBoolean",
  );
  assert.throws(() =>
    root.defineA2UIFunction({
      ...fn,
      allowedCallers: "agentOnly",
      requiresUserActivation: true,
    }),
  );
});

test("the public 1.0 Node harness records renderer messages and keeps legacy harnesses available", async () => {
  const { createA2UITestHarness } =
    await import("a2ui-react-native-renderer/testing");
  const { createA2UITestHarness: pinnedHarness } =
    await import("a2ui-react-native-renderer/v1/testing");
  const { createA2UITestHarness: legacyHarness } =
    await import("a2ui-react-native-renderer/v0_9/testing");
  assert.equal(createA2UITestHarness, pinnedHarness);
  assert.notEqual(createA2UITestHarness, legacyHarness);
  const harness = createA2UITestHarness({ catalogs: [makeCatalog()] });
  try {
    harness.engine.applyMessages([initial(makeCatalog())]);
    assert.equal(harness.engine.getSurface("main").version, "1.0");
    assert.deepEqual(harness.getRendererMessages(), []);
    assert.deepEqual(harness.getActions(), []);
  } finally {
    harness.engine.dispose();
  }
});
