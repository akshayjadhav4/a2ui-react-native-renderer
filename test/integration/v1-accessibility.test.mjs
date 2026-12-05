import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { z } from "zod";

import {
  A2UIChildListSchema,
  A2UIDynamicStringSchema as DynamicStringSchema,
  A2UISurface,
  createA2UIEngine,
} from "a2ui-react-native-renderer";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const catalog = {
  id: "urn:test:accessibility",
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
    Button: {
      schema: z
        .object({
          title: DynamicStringSchema,
          accessibility: z.string().optional(),
        })
        .strict(),
      presenter: ({ props, accessibility }) =>
        React.createElement(
          "NativeButton",
          {
            accessibilityLabel: accessibility?.label ?? props.title,
            accessibilityHint: accessibility?.description,
            accessibilityLiveRegion:
              accessibility?.live === "off" ? "none" : accessibility?.live,
            "aria-hidden": accessibility?.hidden,
            testID: props.accessibility,
          },
          props.title,
        ),
    },
    Text: {
      schema: z.object({ text: z.string() }).strict(),
      presenter: ({ props, accessibility }) =>
        React.createElement(
          "NativeText",
          { accessibilityLabel: accessibility?.label ?? props.text },
          props.text,
        ),
    },
  },
  functions: [
    {
      name: "rowDescription",
      args: z.object({ number: z.number() }),
      returnType: "string",
      execute: ({ number }) => `Row ${number}`,
    },
    {
      name: "describe",
      args: z.object({ text: z.string() }),
      returnType: "string",
      execute: ({ text }) => `Opens ${text}`,
    },
  ],
};

async function withSurface(components, dataModel, run) {
  const engine = createA2UIEngine({ catalogs: [catalog] });
  engine.applyMessage({
    version: "1.0",
    createSurface: {
      surfaceId: "main",
      catalogId: catalog.id,
      dataModel,
      components: Array.isArray(components) ? components : [components],
    },
  });
  let view;
  try {
    await act(() => {
      view = TestRenderer.create(
        React.createElement(A2UISurface, { engine, surfaceId: "main" }),
      );
    });
    await run(view, engine);
  } finally {
    await act(() => view?.unmount());
    engine.dispose();
  }
}

function updateComponent(engine, component) {
  return act(() =>
    engine.applyMessage({
      version: "1.0",
      updateComponents: { surfaceId: "main", components: [component] },
    }),
  );
}

// Adapted from test_accessibility_dynamic_label_and_hidden_binding.
test("resolved metadata overrides visible text and updates native presenter props", async () => {
  const button = {
    id: "root",
    component: "Button",
    title: "Dynamic Action",
    accessibility: "custom",
  };
  await withSurface(
    {
      ...button,
      "@accessibility": {
        label: { "@path": "/buttonLabel" },
        description: {
          "@call": "describe",
          args: { text: { "@path": "/target" } },
        },
        live: "polite",
        hidden: { "@path": "/isButtonHidden" },
      },
    },
    { buttonLabel: "Mute Audio", target: "settings", isButtonHidden: false },
    async (view, engine) => {
      const props = () => view.root.findByType("NativeButton").props;
      assert.equal(props().accessibilityLabel, "Mute Audio");
      assert.equal(props().accessibilityHint, "Opens settings");
      assert.equal(props().accessibilityLiveRegion, "polite");
      assert.equal(props()["aria-hidden"], false);
      assert.equal(props().testID, "custom");

      await act(() =>
        engine.applyMessage({
          version: "1.0",
          updateDataModel: {
            surfaceId: "main",
            path: "/",
            value: {
              buttonLabel: "Unmute Audio",
              target: "audio",
              isButtonHidden: { valid: true },
            },
          },
        }),
      );
      assert.equal(props().accessibilityLabel, "Unmute Audio");
      assert.equal(props().accessibilityHint, "Opens audio");
      assert.equal(props()["aria-hidden"], true);
      assert.equal(props().children, "Dynamic Action");

      const accepted = engine.getSurface("main");
      await updateComponent(engine, {
        ...button,
        "@accessibility": { label: { "@path": "/bad~2" } },
      });
      assert.equal(engine.getSurface("main"), accepted);
      assert.equal(
        engine.getErrors().at(-1).path,
        "/updateComponents/components/0/@accessibility",
      );
      await updateComponent(engine, {
        ...button,
        "@accessibility": { label: { "@path": "/missing" }, live: "assertive" },
      });
      assert.equal(props().accessibilityLabel, "Dynamic Action");
      assert.equal(props().accessibilityLiveRegion, "assertive");
      assert.equal(props()["aria-hidden"], false);

      await updateComponent(engine, button);
      assert.equal(props().accessibilityLabel, "Dynamic Action");
      assert.equal(props().accessibilityLiveRegion, undefined);
    },
  );
});

// Adapted from test_accessibility_v1_0_legacy_bare_accessibility_dual_read.
test("reads legacy accessibility metadata when the catalog has no property by that name", async () => {
  const label = {
    id: "root",
    component: "Text",
    text: "Visible",
    accessibility: { label: "Legacy label" },
  };
  await withSurface(label, {}, async (view, engine) => {
    const props = () => view.root.findByType("NativeText").props;
    assert.equal(props().accessibilityLabel, "Legacy label");
    await updateComponent(engine, {
      ...label,
      "@accessibility": { label: "Explicit label" },
    });
    assert.equal(props().accessibilityLabel, "Explicit label");
    assert.equal(
      engine.getSurface("main").components.root.props.accessibility,
      undefined,
    );
  });
});

test("public presenters receive collection-scoped accessibility after data updates and reordering", async () => {
  await withSurface(
    [
      {
        id: "root",
        component: "List",
        children: { componentId: "row", path: "/rows" },
      },
      {
        id: "row",
        component: "Button",
        title: "Choose",
        "@accessibility": {
          label: { "@path": "name" },
          description: {
            "@call": "rowDescription",
            args: { number: { "@call": "@index", args: { offset: 1 } } },
          },
          hidden: { "@path": "hidden" },
          live: "polite",
        },
      },
    ],
    {
      rows: [
        { name: "Ada", hidden: false },
        { name: "Linus", hidden: true },
      ],
    },
    async (view, engine) => {
      const received = () =>
        view.root.findAllByType("NativeButton").map(({ props }) => ({
          label: props.accessibilityLabel,
          description: props.accessibilityHint,
          hidden: props["aria-hidden"],
          live: props.accessibilityLiveRegion,
          title: props.children,
        }));
      const row = (label, description, hidden) => ({
        label,
        description,
        hidden,
        live: "polite",
        title: "Choose",
      });
      assert.deepEqual(received(), [
        row("Ada", "Row 1", false),
        row("Linus", "Row 2", true),
      ]);
      await act(() =>
        engine.applyMessage({
          version: "1.0",
          updateDataModel: {
            surfaceId: "main",
            path: "/rows/1/name",
            value: "Grace",
          },
        }),
      );
      assert.deepEqual(received(), [
        row("Ada", "Row 1", false),
        row("Grace", "Row 2", true),
      ]);
      await act(() =>
        engine.applyMessage({
          version: "1.0",
          updateDataModel: {
            surfaceId: "main",
            path: "/rows",
            value: [
              { name: "Grace", hidden: true },
              { name: "Ada", hidden: false },
            ],
          },
        }),
      );
      assert.deepEqual(received(), [
        row("Grace", "Row 1", true),
        row("Ada", "Row 2", false),
      ]);
      assert.deepEqual(engine.getErrors(), []);
    },
  );
});

test("a failed accessibility expression preserves the public presenter and its other attributes", async () => {
  await withSurface(
    {
      id: "root",
      component: "Button",
      title: "Visible title",
      "@accessibility": {
        label: { "@call": "missingFunction" },
        description: "Help text",
        live: "assertive",
        hidden: false,
      },
    },
    {},
    async (view) => {
      const { props } = view.root.findByType("NativeButton");
      assert.equal(props.accessibilityLabel, "Visible title");
      assert.equal(props.accessibilityHint, "Help text");
      assert.equal(props.accessibilityLiveRegion, "assertive");
      assert.equal(props["aria-hidden"], false);
      assert.equal(props.children, "Visible title");
    },
  );
});
