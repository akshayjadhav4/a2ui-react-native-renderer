import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";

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
