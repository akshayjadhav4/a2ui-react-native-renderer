import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { z } from "zod";

import { A2UIComponentIdSchema } from "../../lib/module/index.js";
import { createA2UIEngine } from "../../lib/module/protocol/v1_0/core.js";
import { A2UISurfaceContent } from "../../lib/module/react/A2UISurface.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const layout = {
  id: "urn:test:layout",
  protocolVersion: "1.0",
  functions: [],
  components: {
    Card: {
      schema: z.object({ child: A2UIComponentIdSchema }).strict(),
      presenter: ({ props, renderChild }) =>
        React.createElement("LayoutCard", null, renderChild(props.child)),
    },
  },
};
const content = {
  id: "urn:test:content",
  protocolVersion: "1.0",
  functions: [],
  components: {
    Card: {
      schema: z
        .object({
          catalogId: z.string(),
          child: A2UIComponentIdSchema.optional(),
        })
        .strict(),
      presenter: ({ props }) =>
        React.createElement("ContentCard", null, props.catalogId),
    },
  },
};
const legacy = { ...content, id: "urn:test:legacy", protocolVersion: "0.9.1" };
const root = { id: "root", component: "Card", child: "child" };
const child = {
  id: "child",
  component: "Card",
  "@catalogId": content.id,
  catalogId: "Visible product code",
};

function create(engine, fields) {
  engine.applyMessage({
    version: "1.0",
    createSurface: { surfaceId: "main", ...fields },
  });
}

function update(engine, components) {
  engine.applyMessage({
    version: "1.0",
    updateComponents: { surfaceId: "main", components },
  });
}

for (const hasDefault of [true, false]) {
  test(`renders two same-named catalog components ${hasDefault ? "with" : "without"} a surface default`, async () => {
    const engine = createA2UIEngine({ catalogs: [layout, content] });
    const parent = hasDefault ? root : { ...root, "@catalogId": layout.id };
    let view;
    try {
      // Cover both initial composition and streaming across catalogs.
      const fields = hasDefault
        ? { catalogId: layout.id, components: [parent] }
        : { components: [child, parent] };
      create(engine, fields);
      await act(() => {
        view = TestRenderer.create(
          React.createElement(A2UISurfaceContent, {
            engine,
            surfaceId: "main",
            renderPending: () => React.createElement("Pending"),
          }),
        );
      });
      if (hasDefault) {
        assert.equal(view.toJSON().children[0].type, "Pending");
        await act(() => update(engine, [child]));
      }
      assert.equal(view.toJSON().type, "LayoutCard");
      assert.equal(view.toJSON().children[0].type, "ContentCard");
      assert.deepEqual(view.toJSON().children[0].children, [
        "Visible product code",
      ]);
      const surface = engine.getSurface("main");
      assert.equal(surface.catalogId, hasDefault ? layout.id : undefined);
      assert.equal(surface.components.root.catalogId, layout.id);
      assert.equal(surface.components.child.catalogId, content.id);
      assert.deepEqual(surface.components.child.props, {
        catalogId: "Visible product code",
      });
      assert.deepEqual(surface.pendingComponentIds, []);
      assert.deepEqual(engine.getErrors(), []);
      await act(() =>
        update(engine, [{ ...child, catalogId: "Updated product code" }]),
      );
      assert.equal(
        engine.getSurface("main").components.root,
        surface.components.root,
      );
      assert.deepEqual(view.toJSON().children[0].children, [
        "Updated product code",
      ]);
    } finally {
      await act(() => view?.unmount());
      engine.dispose();
    }
  });
}

test("rejects unknown, missing and incompatible catalogs with component diagnostics", () => {
  const engine = createA2UIEngine({ catalogs: [layout, content, legacy] });
  create(engine, { catalogId: legacy.id });
  assert.equal(engine.getSurface("main"), undefined);
  assert.equal(engine.getErrors().at(-1).code, "UNSUPPORTED_VERSION");
  assert.equal(engine.getErrors().at(-1).path, "/createSurface/catalogId");
  create(engine, { components: [{ ...root, "@catalogId": layout.id }, child] });
  const accepted = engine.getSurface("main");
  assert.ok(accepted);
  for (const [catalogId, code] of [
    ["urn:test:unknown", "UNKNOWN_CATALOG"],
    [undefined, "UNKNOWN_CATALOG"],
    [legacy.id, "UNSUPPORTED_VERSION"],
  ]) {
    update(engine, [{ ...child, "@catalogId": catalogId }]);
    assert.equal(engine.getSurface("main"), accepted);
    const error = engine.getErrors().at(-1);
    assert.equal(error.code, code);
    assert.equal(error.surfaceId, "main");
    assert.equal(error.componentId, "child");
    assert.equal(error.catalogId, catalogId);
    assert.equal(error.path, "/updateComponents/components/0/@catalogId");
  }
  engine.dispose();
});

test("a mixed graph validates one global set of component IDs and references", () => {
  const engine = createA2UIEngine({ catalogs: [layout, content] });
  create(engine, { catalogId: layout.id, components: [root, child] });
  const accepted = engine.getSurface("main");
  assert.ok(accepted);

  update(engine, [root, { ...child, id: "root" }]);
  assert.equal(engine.getErrors().at(-1).code, "INVALID_REFERENCE");
  assert.equal(engine.getSurface("main"), accepted);

  update(engine, [{ ...child, child: "root" }]);
  assert.equal(engine.getErrors().at(-1).code, "INVALID_REFERENCE");
  assert.equal(engine.getSurface("main"), accepted);

  update(engine, [
    { ...root, child: "pending" },
    { ...child, "@catalogId": "urn:test:unknown" },
  ]);
  assert.equal(engine.getErrors().at(-1).code, "UNKNOWN_CATALOG");
  assert.equal(engine.getSurface("main"), accepted);

  update(engine, [{ id: "child", component: "Card", child: "grandchild" }]);
  assert.equal(engine.getSurface("main").components.child.catalogId, layout.id);
  assert.deepEqual(engine.getSurface("main").pendingComponentIds, [
    "grandchild",
  ]);
  engine.dispose();
});
