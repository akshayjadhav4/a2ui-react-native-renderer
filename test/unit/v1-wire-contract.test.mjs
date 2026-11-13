import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import { SurfaceMessageSchema } from "../../lib/module/protocol/v1_0/wireSchemas.js";

function readSchema(name) {
  const url = new URL(`../fixtures/a2ui/v1_0/${name}.json`, import.meta.url);
  return JSON.parse(readFileSync(url, "utf8"));
}

const agentSchema = readSchema("agent_to_renderer");
const rendererSchema = readSchema("renderer_to_agent");
const ajv = new Ajv2020({ strict: false, validateFormats: false });
ajv.addSchema(readSchema("common_types"));
ajv.addSchema({
  $id: new URL("catalog.json", agentSchema.$id).href,
  $defs: {
    anyComponent: {
      type: "object",
      properties: { component: { const: "Label" }, text: { type: "string" } },
      required: ["component", "text"],
    },
    anyFunction: {
      type: "object",
      properties: { "@call": { const: "getTimezone" } },
      required: ["@call"],
    },
  },
});

const validateAgentMessage = ajv.compile(agentSchema);
const validateRendererMessage = ajv.compile(rendererSchema);
const catalogDefinition = readSchema("catalog_definition");
ajv.addSchema(catalogDefinition);
const validateCatalog = ajv.getSchema(catalogDefinition.$id);
const validateAgentCapabilities = ajv.compile(readSchema("agent_capabilities"));
const validateRendererCapabilities = ajv.compile(
  readSchema("renderer_capabilities"),
);
const validateRendererDataModel = ajv.compile(
  readSchema("renderer_data_model"),
);
const createSurface = {
  surfaceId: "example",
  components: [{ id: "root", component: "Label", text: "Hello" }],
  dataModel: { title: "Hello" },
};
const action = {
  name: "submit",
  surfaceId: "example",
  sourceComponentId: "root",
  timestamp: "2026-11-13T00:00:00Z",
  context: { title: "Edited" },
};

test("the pinned catalog and capability schemas validate an inline catalog offline", () => {
  const catalog = { catalogId: "urn:test:catalog", protocolVersion: "1.0" };
  const supportedCatalogIds = [catalog.catalogId];
  assert.equal(
    validateCatalog(catalog),
    true,
    ajv.errorsText(validateCatalog.errors),
  );
  assert.equal(
    validateAgentCapabilities({
      "1.0": { supportedCatalogIds, acceptsInlineCatalogs: true },
    }),
    true,
  );
  assert.equal(
    validateAgentCapabilities({ "1.0": { acceptsInlineCatalogs: "yes" } }),
    false,
  );
  assert.equal(
    validateRendererCapabilities({
      "1.0": { supportedCatalogIds, inlineCatalogs: [catalog] },
    }),
    true,
  );
  assert.equal(
    validateRendererCapabilities({
      "1.0": {
        supportedCatalogIds,
        inlineCatalogs: [{ protocolVersion: "1.0" }],
      },
    }),
    false,
  );
});

test("the pinned renderer data-model schema requires 1.0 and object-valued surfaces", () => {
  const surfaces = { example: { input: "Edited" } };
  assert.equal(validateRendererDataModel({ version: "1.0", surfaces }), true);
  assert.equal(
    validateRendererDataModel({ version: "v0.9.1", surfaces }),
    false,
  );
  assert.equal(
    validateRendererDataModel({ version: "1.0", surfaces: { example: [] } }),
    false,
  );
});

test("the upstream agent schema accepts inline creation and explicit deletion", () => {
  const messages = [
    { version: "1.0", createSurface },
    {
      version: "1.0",
      updateDataModel: { surfaceId: "example", path: "/title", value: null },
    },
  ];
  for (const message of messages) {
    assert.equal(
      validateAgentMessage(message),
      true,
      ajv.errorsText(validateAgentMessage.errors),
    );
    assert.equal(validateRendererMessage(message), false);
  }
});

test("the upstream agent schema rejects legacy fields and missing update values", () => {
  assert.equal(
    validateAgentMessage({ version: "v0.9.1", createSurface }),
    false,
  );
  assert.equal(
    validateAgentMessage({
      version: "1.0",
      createSurface: { ...createSurface, theme: {} },
    }),
    false,
  );
  assert.equal(
    validateAgentMessage({
      version: "1.0",
      updateDataModel: { surfaceId: "example" },
    }),
    false,
  );
});

test("the upstream renderer schema validates a versioned action", () => {
  const message = { version: "1.0", action };
  assert.equal(
    validateRendererMessage(message),
    true,
    ajv.errorsText(validateRendererMessage.errors),
  );
  assert.equal(validateAgentMessage(message), false);
  assert.equal(
    validateRendererMessage({ ...message, version: "v0.9.1" }),
    false,
  );
  assert.equal(
    validateRendererMessage({ ...message, action: { name: "submit" } }),
    false,
  );
});

test("the 1.0 parser accepts all four surface envelopes and preserves their data", () => {
  const component = {
    ...createSurface.components[0],
    "@catalogId": "urn:test:catalog",
    "@accessibility": { label: "Greeting", live: "polite" },
    "@metadata": { extensions: { test_source: "fixture" } },
  };
  const messages = [
    { version: "1.0", createSurface: { surfaceId: "example" } },
    {
      version: "1.0",
      createSurface: {
        ...createSurface,
        components: [component],
        sendDataModel: false,
        metadata: { extensions: { _test_owner: "example", 日本語_1: true } },
      },
    },
    {
      version: "1.0",
      updateComponents: { surfaceId: "example", components: [component] },
    },
    {
      version: "1.0",
      updateDataModel: { surfaceId: "example", path: "/title", value: null },
    },
    { version: "1.0", deleteSurface: { surfaceId: "example" } },
  ];
  for (const message of messages) {
    assert.equal(
      validateAgentMessage(message),
      true,
      ajv.errorsText(validateAgentMessage.errors),
    );
    assert.deepEqual(SurfaceMessageSchema.parse(message), message);
  }
});

test("the 1.0 parser rejects invalid surface envelopes", () => {
  const deleteSurface = { surfaceId: "example" };
  const messages = [
    { version: "v0.9.1", createSurface },
    { version: "v1.0", createSurface },
    { version: "1.0", createSurface, deleteSurface },
    { version: "1.0", createSurface: { ...createSurface, theme: {} } },
    { version: "1.0", createSurface: { ...createSurface, dataModel: [] } },
    {
      version: "1.0",
      updateComponents: { surfaceId: "example", components: [] },
    },
    { version: "1.0", updateDataModel: { surfaceId: "example" } },
    { version: "1.0", deleteSurface: { ...deleteSurface, reason: "extra" } },
  ];
  for (const message of messages) {
    assert.equal(validateAgentMessage(message), false, JSON.stringify(message));
    assert.equal(
      SurfaceMessageSchema.safeParse(message).success,
      false,
      JSON.stringify(message),
    );
  }
  assert.equal(
    SurfaceMessageSchema.safeParse({
      version: "1.0",
      updateDataModel: { surfaceId: "example", value: undefined },
    }).success,
    false,
  );
});
