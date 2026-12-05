import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { z } from "zod";

import { ActionSchema } from "../../lib/module/protocol/v1_0/actions.js";
import { createA2UIEngine } from "../../lib/module/protocol/v1_0/core.js";
import { A2UISurfaceContent } from "../../lib/module/react/A2UISurface.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const catalog = {
  id: "urn:test:metadata",
  components: {
    Button: {
      schema: z.object({ metadata: z.string(), action: ActionSchema }).strict(),
      presenter: ({ props, dispatch }) =>
        React.createElement("NativeButton", {
          title: props.metadata,
          onPress: (metadata) => dispatch(props.action, metadata),
        }),
    },
  },
};
const root = {
  id: "root",
  component: "Button",
  metadata: "Submit",
  action: { event: { name: "submit" } },
};

function create(engine, component, metadata) {
  engine.applyMessage({
    version: "1.0",
    createSurface: {
      surfaceId: "main",
      catalogId: catalog.id,
      metadata,
      components: [component],
    },
  });
}

function update(engine, component) {
  engine.applyMessage({
    version: "1.0",
    updateComponents: { surfaceId: "main", components: [component] },
  });
}

test("preserves surface and component metadata as detached data and clears omitted metadata", () => {
  const engine = createA2UIEngine({ catalogs: [catalog] });
  const surfaceMetadata = { extensions: { vendor_session: "session" } };
  const componentMetadata = {
    extensions: {
      a2ui_future: null,
      équipe_tag: { "@call": "unregistered", entries: [1, { enabled: true }] },
    },
  };
  create(engine, { ...root, "@metadata": componentMetadata }, surfaceMetadata);
  const accepted = engine.getSurface("main");
  assert.deepEqual(accepted.metadata, surfaceMetadata);
  assert.deepEqual(accepted.components.root.metadata, componentMetadata);
  assert.deepEqual(accepted.components.root.props, {
    metadata: root.metadata,
    action: root.action,
  });

  surfaceMetadata.extensions.vendor_session = "changed";
  componentMetadata.extensions.équipe_tag.entries[1].enabled = false;
  assert.equal(accepted.metadata.extensions.vendor_session, "session");
  const item =
    accepted.components.root.metadata.extensions.équipe_tag.entries[1];
  assert.equal(item.enabled, true);
  assert.ok(Object.isFrozen(item));

  const invalid = [
    { extensions: { "vendor-invalid": true } },
    { extensions: { vendor_invalid: () => {} } },
  ];
  for (const metadata of invalid) {
    update(engine, { ...root, "@metadata": metadata });
    assert.equal(engine.getSurface("main"), accepted);
    assert.equal(engine.getErrors().at(-1).code, "INVALID_MESSAGE");
  }

  const observed = [];
  const unsubscribe = engine.subscribeSurface("main", () =>
    observed.push(engine.getSurface("main").components.root.metadata),
  );
  update(engine, root);
  assert.deepEqual(observed, [undefined]);
  assert.equal(engine.getSurface("main").metadata, accepted.metadata);
  unsubscribe();
  engine.dispose();
});

test("dispatch sends explicit action metadata and validates it against the pinned wire schema", async () => {
  const messages = [];
  const engine = createA2UIEngine({
    catalogs: [catalog],
    onRendererMessage: (message) => messages.push(message),
  });
  const inboundMetadata = { extensions: { vendor_private: "surface data" } };
  create(engine, { ...root, "@metadata": inboundMetadata }, inboundMetadata);
  let view;
  try {
    await act(() => {
      view = TestRenderer.create(
        React.createElement(A2UISurfaceContent, { engine, surfaceId: "main" }),
      );
    });
    const press = view.root.findByType("NativeButton").props.onPress;
    assert.equal(view.root.findByType("NativeButton").props.title, "Submit");
    await act(() => press());
    assert.equal(Object.hasOwn(messages[0].action, "metadata"), false);

    const metadata = { extensions: { vendor_audit: { tags: ["approved"] } } };
    await act(() => press(metadata));
    assert.deepEqual(messages[1].action.metadata, metadata);
    metadata.extensions.vendor_audit.tags.push("changed");
    assert.deepEqual(messages[1].action.metadata.extensions.vendor_audit.tags, [
      "approved",
    ]);

    function readSchema(name) {
      return JSON.parse(
        readFileSync(
          new URL(`../fixtures/a2ui/v1_0/${name}.json`, import.meta.url),
          "utf8",
        ),
      );
    }
    const ajv = new Ajv2020({ strict: false, validateFormats: false });
    ajv.addSchema(readSchema("common_types"));
    ajv.addSchema({
      $id: "https://a2ui.org/specification/v1_0/catalog.json",
      $defs: { anyFunction: false },
    });
    const validate = ajv.compile(readSchema("renderer_to_agent"));
    assert.equal(validate(messages[1]), true, JSON.stringify(validate.errors));

    await act(() => press({ extensions: { "invalid-key": true } }));
    assert.equal(messages.length, 2);
    assert.equal(engine.getErrors().at(-1).code, "INVALID_MESSAGE");
  } finally {
    await act(() => view?.unmount());
    engine.dispose();
  }
});
