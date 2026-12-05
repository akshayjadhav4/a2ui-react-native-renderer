import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { z } from "zod";

import { exportA2UIV1CatalogSchema } from "../../lib/module/catalog-schema.js";
import { DynamicStringSchema } from "../../lib/module/protocol/v1_0/bindings.js";
import { createA2UIEngine } from "../../lib/module/protocol/v1_0/core.js";
import { A2UISurfaceContent } from "../../lib/module/react/A2UISurface.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const catalog = {
  id: "urn:test:form",
  protocolVersion: "1.0",
  components: {
    Input: {
      schema: z.object({ value: DynamicStringSchema }).strict(),
      presenter: ({ props }) =>
        React.createElement("NativeInput", {
          value: props.value,
          onChangeText: props.setValue,
        }),
    },
  },
};

function readSchema(name) {
  return JSON.parse(
    readFileSync(
      new URL(`../fixtures/a2ui/v1_0/${name}.json`, import.meta.url),
      "utf8",
    ),
  );
}

test("advertises compatible catalogs and includes selected inline documents only after opt-in", () => {
  const secondary = {
    ...catalog,
    id: "urn:test:secondary",
    protocolVersion: undefined,
  };
  const legacy = {
    ...catalog,
    id: "urn:test:legacy",
    protocolVersion: "0.9.1",
  };
  const engine = createA2UIEngine({ catalogs: [catalog, secondary, legacy] });
  const supportedCatalogIds = [catalog.id, secondary.id];
  const inline = exportA2UIV1CatalogSchema(catalog);
  const inlineCatalogs = [inline];
  assert.deepEqual(engine.getRendererCapabilities(), {
    "1.0": { supportedCatalogIds },
  });
  assert.deepEqual(
    engine.getRendererCapabilities({
      agentCapabilities: { "1.0": { acceptsInlineCatalogs: false } },
      inlineCatalogs,
    }),
    { "1.0": { supportedCatalogIds } },
  );
  const agentCapabilities = { "1.0": { acceptsInlineCatalogs: true } };
  const result = engine.getRendererCapabilities({
    agentCapabilities,
    inlineCatalogs,
  });
  assert.deepEqual(result, { "1.0": { supportedCatalogIds, inlineCatalogs } });
  assert.ok(Object.isFrozen(result["1.0"].supportedCatalogIds));
  assert.ok(Object.isFrozen(result["1.0"].inlineCatalogs[0].components.Input));
  inline.components.Input.description = "Edited";
  assert.equal(
    result["1.0"].inlineCatalogs[0].components.Input.description,
    undefined,
  );
  assert.throws(
    () =>
      engine.getRendererCapabilities({
        agentCapabilities,
        inlineCatalogs: [{ ...inline, catalogId: legacy.id }],
      }),
    /must be registered/,
  );
  assert.throws(
    () =>
      engine.getRendererCapabilities({
        agentCapabilities,
        inlineCatalogs: [{ ...inline, protocolVersion: "0.9.1" }],
      }),
    /must be registered/,
  );
  assert.throws(
    () =>
      engine.getRendererCapabilities({
        agentCapabilities,
        inlineCatalogs: [inline, inline],
      }),
    /Duplicate inline/,
  );

  const ajv = new Ajv2020({ strict: false });
  ajv.addSchema(readSchema("common_types"));
  ajv.addSchema(readSchema("catalog_definition"));
  const validate = ajv.compile(readSchema("renderer_capabilities"));
  assert.equal(validate(result), true, JSON.stringify(validate.errors));
  engine.dispose();
});

function createSurface(engine, surfaceId, sendDataModel, dataModel) {
  engine.applyMessage({
    version: "1.0",
    createSurface: {
      surfaceId,
      catalogId: catalog.id,
      sendDataModel,
      dataModel,
      components: [
        { id: "root", component: "Input", value: { "@path": "/name" } },
      ],
    },
  });
}

test("exports the latest edits for selected opted-in surfaces on the current connection", async () => {
  const engine = createA2UIEngine({ catalogs: [catalog] });
  const otherConnection = createA2UIEngine({ catalogs: [catalog] });
  createSurface(engine, "form", true, { name: "Ada", items: ["a", "b", "c"] });
  createSurface(engine, "private", false, { name: "Private" });
  createSurface(engine, "unselected", true, { name: "Unselected" });
  createSurface(otherConnection, "form", true, { name: "Other agent" });
  createSurface(otherConnection, "otherOnly", true, { name: "Other surface" });
  let view;
  try {
    await act(() => {
      view = TestRenderer.create(
        React.createElement(A2UISurfaceContent, { engine, surfaceId: "form" }),
      );
    });
    await act(() =>
      view.root.findByType("NativeInput").props.onChangeText("Grace"),
    );
    await act(() =>
      engine.applyMessage({
        version: "1.0",
        updateDataModel: { surfaceId: "form", path: "/items/1", value: null },
      }),
    );
    const result = engine.getRendererDataModel([
      "form",
      "form",
      "private",
      "otherOnly",
    ]);
    assert.deepEqual(result, {
      version: "1.0",
      surfaces: { form: { name: "Grace", items: ["a", null, "c"] } },
    });
    assert.equal(
      otherConnection.getRendererDataModel(["form"]).surfaces.form.name,
      "Other agent",
    );
    assert.equal(engine.getRendererDataModel([]), undefined);
    const validate = new Ajv2020({ strict: false }).compile(
      readSchema("renderer_data_model"),
    );
    assert.equal(validate(result), true, JSON.stringify(validate.errors));
    assert.ok(Object.isFrozen(result.surfaces.form.items));
    await act(() =>
      view.root.findByType("NativeInput").props.onChangeText("Lin"),
    );
    assert.equal(result.surfaces.form.name, "Grace");
    await act(() =>
      engine.applyMessage({
        version: "1.0",
        deleteSurface: { surfaceId: "form" },
      }),
    );
    assert.equal(engine.getRendererDataModel(["form", "private"]), undefined);
  } finally {
    await act(() => view?.unmount());
    engine.dispose();
    otherConnection.dispose();
  }
});

test("reports a selected non-object model before emitting schema-invalid metadata", () => {
  const engine = createA2UIEngine({ catalogs: [catalog] });
  createSurface(engine, "form", true, {});
  engine.applyMessage({
    version: "1.0",
    updateDataModel: { surfaceId: "form", path: "/", value: ["value"] },
  });
  assert.throws(
    () => engine.getRendererDataModel(["form"]),
    /must have a JSON object data model/,
  );
  engine.dispose();
});
