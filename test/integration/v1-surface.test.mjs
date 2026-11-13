import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { z } from "zod";

import {
  A2UIComponentIdSchema,
  defineA2UICatalog,
} from "../../lib/module/index.js";
import { createA2UIV1Engine } from "../../lib/module/protocol/v1_0/core.js";
import { A2UISurfaceContent } from "../../lib/module/react/A2UISurface.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const catalog = defineA2UICatalog({
  id: "urn:test:catalog",
  components: {
    Container: {
      schema: z.object({ child: A2UIComponentIdSchema }).strict(),
      presenter: ({ props, renderChild }) =>
        React.createElement("NativeContainer", null, renderChild(props.child)),
    },
    Label: {
      schema: z.object({ text: z.string() }).strict(),
      presenter: ({ props, scope }) =>
        React.createElement(
          "NativeLabel",
          null,
          `${props.text} ${scope.value.name}`,
        ),
    },
  },
});

function initialMessage() {
  return {
    version: "1.0",
    createSurface: {
      surfaceId: "main",
      components: [
        {
          id: "root",
          component: "Label",
          "@catalogId": catalog.id,
          text: "Hello",
        },
      ],
      dataModel: { name: "Ada", details: { active: true } },
    },
  };
}

test("one message publishes and mounts a complete 1.0 surface", async () => {
  const engine = createA2UIV1Engine({ catalogs: [catalog] });
  const observed = [];
  const unsubscribe = engine.subscribeSurface("main", () =>
    observed.push(engine.getSurface("main")),
  );
  let view;
  try {
    await act(() => {
      view = TestRenderer.create(
        React.createElement(A2UISurfaceContent, { engine, surfaceId: "main" }),
      );
    });
    assert.equal(view.toJSON(), null);
    const message = initialMessage();
    await act(() => engine.applyMessage(message));
    assert.deepEqual(view.toJSON().children, ["Hello Ada"]);
    assert.equal(observed.length, 1);
    const [surface] = observed;
    assert.equal(surface.version, "1.0");
    assert.equal(surface.catalogId, undefined);
    assert.equal(surface.components.root.catalogId, catalog.id);
    assert.equal(surface.revision, 1);
    assert.ok(Object.isFrozen(surface.dataModel.details));
    message.createSurface.dataModel.details.active = false;
    assert.equal(surface.dataModel.details.active, true);
  } finally {
    await act(() => view?.unmount());
    unsubscribe();
    engine.dispose();
  }
});

test("rejected 1.0 creates leave no partial state and preserve an accepted surface", () => {
  const engine = createA2UIV1Engine({ catalogs: [catalog] });
  const invalid = initialMessage();
  invalid.createSurface.components.push({
    id: "other",
    component: "Unknown",
    "@catalogId": catalog.id,
  });
  engine.applyMessage(invalid);
  assert.equal(engine.getSurface("main"), undefined);
  assert.equal(engine.getErrors().at(-1).code, "UNKNOWN_COMPONENT");

  engine.applyMessage(initialMessage());
  const accepted = engine.getSurface("main");
  assert.ok(accepted);
  engine.applyMessage(initialMessage());
  assert.equal(engine.getSurface("main"), accepted);
  engine.dispose();
});

test("1.0 creation rejects an oversized initial model without publishing a surface", () => {
  const engine = createA2UIV1Engine({
    catalogs: [catalog],
    limits: { maxDataModelBytes: 8 },
  });
  engine.applyMessage(initialMessage());
  assert.equal(engine.getSurface("main"), undefined);
  assert.equal(engine.getErrors().at(-1).code, "RESOURCE_LIMIT_EXCEEDED");
  engine.dispose();
});

test("streamed 1.0 components fill a pending child and deletion unmounts the surface", async () => {
  const engine = createA2UIV1Engine({ catalogs: [catalog] });
  let view;
  try {
    engine.applyMessage({
      version: "1.0",
      createSurface: {
        surfaceId: "main",
        catalogId: catalog.id,
        dataModel: { name: "Ada" },
      },
    });
    await act(() => {
      view = TestRenderer.create(
        React.createElement(A2UISurfaceContent, {
          engine,
          surfaceId: "main",
          renderPending: ({ componentId }) =>
            React.createElement("Pending", null, componentId),
        }),
      );
    });
    assert.deepEqual(view.toJSON().children, ["root"]);
    const send = (components) =>
      act(() =>
        engine.applyMessage({
          version: "1.0",
          updateComponents: { surfaceId: "main", components },
        }),
      );
    await send([{ id: "root", component: "Container", child: "label" }]);
    assert.equal(view.toJSON().children[0].type, "Pending");
    await send([{ id: "label", component: "Label", text: "Hello" }]);
    const accepted = engine.getSurface("main");
    const label = accepted.components.label;
    assert.deepEqual(view.toJSON().children[0].children, ["Hello Ada"]);
    await send([{ id: "root", component: "Container", child: "root" }]);
    assert.equal(engine.getSurface("main"), accepted);
    assert.equal(engine.getErrors().at(-1).code, "INVALID_REFERENCE");
    await send([{ id: "root", component: "Container", child: "label" }]);
    assert.equal(engine.getSurface("main").components.label, label);
    await send([{ id: "label", component: "Label", text: "Welcome" }]);
    assert.deepEqual(view.toJSON().children[0].children, ["Welcome Ada"]);
    await act(() =>
      engine.applyMessage({
        version: "1.0",
        deleteSurface: { surfaceId: "main" },
      }),
    );
    assert.equal(view.toJSON(), null);
    assert.equal(engine.getSurface("main"), undefined);
  } finally {
    await act(() => view?.unmount());
    engine.dispose();
  }
});

test("1.0 lifecycle rejects wrong-version and absent-surface updates and reserves accepted IDs", () => {
  const engine = createA2UIV1Engine({ catalogs: [catalog] });
  const updateComponents = {
    surfaceId: "main",
    components: [
      {
        id: "root",
        component: "Label",
        "@catalogId": catalog.id,
        text: "Changed",
      },
    ],
  };
  engine.applyMessage({ version: "1.0", updateComponents });
  assert.equal(engine.getErrors().at(-1).code, "INVALID_MESSAGE");
  engine.applyMessage(initialMessage());
  const accepted = engine.getSurface("main");
  engine.applyMessage({ version: "v0.9.1", updateComponents });
  assert.equal(engine.getErrors().at(-1).code, "UNSUPPORTED_VERSION");
  assert.equal(engine.getSurface("main"), accepted);
  engine.applyMessage({ version: "1.0", updateComponents });
  assert.equal(engine.getSurface("main").components.root.props.text, "Changed");
  engine.applyMessage({ version: "1.0", deleteSurface: { surfaceId: "main" } });
  const errors = engine.getErrors();
  engine.applyMessage({ version: "1.0", deleteSurface: { surfaceId: "main" } });
  assert.equal(engine.getErrors(), errors);
  engine.applyMessage(initialMessage());
  assert.equal(engine.getSurface("main"), undefined);
  assert.match(engine.getErrors().at(-1).message, /already been used/);
  engine.dispose();
});
