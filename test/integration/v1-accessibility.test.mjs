import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { z } from "zod";

import { DynamicStringSchema } from "../../lib/module/protocol/v1_0/bindings.js";
import { createA2UIEngine } from "../../lib/module/protocol/v1_0/core.js";
import { A2UISurfaceContent } from "../../lib/module/react/A2UISurface.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const catalog = {
  id: "urn:test:accessibility",
  components: {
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
      name: "describe",
      args: z.object({ text: z.string() }),
      returnType: "string",
      execute: ({ text }) => `Opens ${text}`,
    },
  ],
};

async function withSurface(component, dataModel, run) {
  const engine = createA2UIEngine({ catalogs: [catalog] });
  engine.applyMessage({
    version: "1.0",
    createSurface: {
      surfaceId: "main",
      catalogId: catalog.id,
      dataModel,
      components: [component],
    },
  });
  let view;
  try {
    await act(() => {
      view = TestRenderer.create(
        React.createElement(A2UISurfaceContent, { engine, surfaceId: "main" }),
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
