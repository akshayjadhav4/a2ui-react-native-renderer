import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { z } from "zod";

import {
  A2UIChildListSchema,
  A2UIComponentIdSchema,
} from "../../lib/module/index.js";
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

const constrainedLayout = {
  ...layout,
  components: {
    Menu: {
      schema: z.object({ children: A2UIChildListSchema }).strict(),
      presenter: () => null,
      allowedParents: ["Surface"],
      allowedChildren: ["MenuItem"],
    },
  },
};
const constrainedContent = {
  ...content,
  components: {
    MenuItem: {
      schema: z.object({}).strict(),
      presenter: () => null,
      allowedParents: ["Menu"],
    },
    Divider: { schema: z.object({}).strict(), presenter: () => null },
    RootOnly: {
      schema: z.object({}).strict(),
      presenter: () => null,
      allowedParents: ["Surface"],
    },
  },
};
const menu = { id: "root", component: "Menu", children: ["item"] };
const menuItem = {
  id: "item",
  component: "MenuItem",
  "@catalogId": content.id,
};

test("validates the root against the implicit Surface and emits a schema-valid error", () => {
  const outbound = [];
  const engine = createA2UIEngine({
    catalogs: [constrainedLayout, constrainedContent],
    onRendererMessage: (message) => outbound.push(message),
  });
  create(engine, { components: [{ ...menuItem, id: "root" }] });
  assert.equal(engine.getSurface("main"), undefined);
  assert.deepEqual(engine.getErrors().at(-1), {
    code: "UNALLOWED_PARENT",
    message:
      'A2UI component type "MenuItem" does not allow "Surface" as a parent',
    severity: "error",
    surfaceId: "main",
    catalogId: content.id,
    componentId: "root",
    path: "/components/root",
  });

  const ajv = new Ajv2020({ strict: false, validateFormats: false });
  function load(name) {
    return JSON.parse(
      readFileSync(
        new URL(`../fixtures/a2ui/v1_0/${name}.json`, import.meta.url),
      ),
    );
  }
  ajv.addSchema(load("common_types"));
  ajv.addSchema({
    $id: "https://a2ui.org/specification/v1_0/catalog.json",
    $defs: { anyFunction: false },
  });
  const validate = ajv.compile(load("renderer_to_agent"));
  assert.equal(outbound.length, 1);
  assert.equal(validate(outbound[0]), true, JSON.stringify(validate.errors));
  assert.equal(outbound[0].error.code, "UNALLOWED_PARENT");
  assert.equal(outbound[0].error.path, "/components/root");

  create(engine, { catalogId: layout.id, components: [menu, menuItem] });
  assert.deepEqual(engine.getSurface("main").pendingComponentIds, []);
  update(engine, [{ ...menuItem, component: "Divider" }]);
  assert.equal(outbound.length, 2);
  assert.equal(validate(outbound[1]), true, JSON.stringify(validate.errors));
  assert.equal(outbound[1].error.code, "UNALLOWED_CHILD");
  engine.dispose();
});

test("validates streamed template references and preserves the accepted graph", () => {
  const engine = createA2UIEngine({
    catalogs: [constrainedLayout, constrainedContent],
  });
  // Adapted from the pinned test_v10_topology_template_child_reachable case.
  const templateMenu = {
    ...menu,
    children: { componentId: "item", path: "/items" },
  };
  create(engine, { catalogId: layout.id, components: [templateMenu] });
  const pending = engine.getSurface("main");
  assert.deepEqual(pending.pendingComponentIds, ["item"]);

  update(engine, [{ ...menuItem, component: "Divider" }]);
  assert.equal(engine.getSurface("main"), pending);
  assert.equal(engine.getErrors().at(-1).code, "UNALLOWED_CHILD");
  assert.equal(engine.getErrors().at(-1).catalogId, layout.id);
  assert.equal(engine.getErrors().at(-1).componentId, "root");

  update(engine, [menuItem]);
  const accepted = engine.getSurface("main");
  assert.deepEqual(accepted.pendingComponentIds, []);

  update(engine, [{ ...menuItem, component: "RootOnly" }]);
  assert.equal(engine.getSurface("main"), accepted);
  assert.equal(engine.getErrors().at(-1).code, "UNALLOWED_PARENT");
  assert.equal(engine.getErrors().at(-1).catalogId, content.id);
  assert.equal(engine.getErrors().at(-1).componentId, "item");
  engine.dispose();
});

test("placement uses the resolved definition when catalogs share a type name", () => {
  const restrictedContent = {
    ...content,
    components: {
      Card: { ...content.components.Card, allowedParents: [] },
    },
  };
  const engine = createA2UIEngine({ catalogs: [layout, restrictedContent] });
  create(engine, { catalogId: layout.id, components: [root] });
  const accepted = engine.getSurface("main");
  update(engine, [child]);
  assert.equal(engine.getSurface("main"), accepted);
  assert.equal(engine.getErrors().at(-1).code, "UNALLOWED_PARENT");
  assert.equal(engine.getErrors().at(-1).catalogId, content.id);
  update(engine, [{ id: "child", component: "Card", child: "pending" }]);
  assert.deepEqual(engine.getSurface("main").pendingComponentIds, ["pending"]);
  engine.dispose();
});
