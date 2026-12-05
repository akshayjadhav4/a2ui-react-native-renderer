import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import { z } from "zod";

import { createA2UIEngine } from "../../lib/module/protocol/v1_0/core.js";

const catalogId = "urn:test:device";
const readSchema = (name) =>
  JSON.parse(
    readFileSync(
      new URL(`../fixtures/a2ui/v1_0/${name}.json`, import.meta.url),
      "utf8",
    ),
  );
const agentSchema = readSchema("agent_to_renderer");
const ajv = new Ajv2020({ strict: false, validateFormats: false });
ajv.addSchema(readSchema("common_types"));
ajv.addSchema({
  $id: new URL("catalog.json", agentSchema.$id).href,
  $defs: {
    anyComponent: { type: "object" },
    anyFunction: {
      type: "object",
      properties: { "@call": { type: "string" }, args: { type: "object" } },
      required: ["@call"],
    },
  },
});
const validateAgent = ajv.compile(agentSchema);
const validateRenderer = ajv.compile(readSchema("renderer_to_agent"));

function setup(functions) {
  const messages = [];
  const engine = createA2UIEngine({
    catalogs: [{ id: catalogId, components: {}, functions }],
    onRendererMessage(message) {
      messages.push(message);
    },
  });
  return { engine, messages };
}

function request(functionCallId, name, args, surfaceId) {
  return {
    version: "1.0",
    callRendererFunction: {
      functionCallId,
      ...(surfaceId === undefined ? {} : { surfaceId }),
      callFunction: { "@call": name, catalogId, args },
    },
  };
}

function apply(engine, message) {
  assert.equal(
    validateAgent(message),
    true,
    ajv.errorsText(validateAgent.errors),
  );
  engine.applyMessage(message);
}

async function settle() {
  await new Promise((resolve) => setImmediate(resolve));
}

function getResponses(messages) {
  for (const message of messages) {
    assert.equal(
      validateRenderer(message),
      true,
      ajv.errorsText(validateRenderer.errors),
    );
  }
  return messages.map((message) => message.rendererFunctionResponse);
}

test("answers agent calls once, correlates async results, and encodes void as null", async () => {
  let resolveTimezone;
  let executions = 0;
  const { engine, messages } = setup([
    {
      name: "getTimezone",
      args: z.object({}),
      returnType: "string",
      allowedCallers: "agentOnly",
      execute() {
        executions++;
        return new Promise((resolve) => {
          resolveTimezone = resolve;
        });
      },
    },
    {
      name: "acknowledge",
      args: z.object({}),
      returnType: "void",
      allowedCallers: "rendererOrAgent",
      execute() {},
    },
  ]);
  const pending = request("timezone", "getTimezone", {});
  apply(engine, pending);
  apply(engine, pending);
  apply(engine, request("ack", "acknowledge", {}));
  await settle();
  assert.deepEqual(getResponses(messages), [
    { functionCallId: "ack", value: null },
  ]);

  resolveTimezone("Asia/Kolkata");
  await settle();
  apply(engine, pending);
  assert.equal(executions, 1);
  assert.deepEqual(getResponses(messages), [
    { functionCallId: "ack", value: null },
    { functionCallId: "timezone", value: "Asia/Kolkata" },
  ]);
  engine.dispose();
});

test("resolves arguments at the named surface root or in an isolated empty model", async () => {
  const { engine, messages } = setup([
    {
      name: "echo",
      args: z.object({ value: z.string().default("missing") }),
      returnType: "string",
      allowedCallers: "agentOnly",
      execute: ({ value }) => value,
    },
  ]);
  engine.applyMessage({
    version: "1.0",
    createSurface: {
      surfaceId: "form",
      dataModel: { timezone: "Asia/Kolkata" },
    },
  });
  const args = { value: { "@path": "/timezone" } };
  apply(engine, request("isolated", "echo", args));
  apply(engine, request("scoped", "echo", args, "form"));
  apply(engine, request("missing", "echo", args, "gone"));
  await settle();
  const responses = new Map(
    getResponses(messages).map((item) => [item.functionCallId, item]),
  );
  assert.equal(responses.get("isolated").value, "missing");
  assert.equal(responses.get("scoped").value, "Asia/Kolkata");
  assert.equal(responses.get("missing").error.code, "INVALID_FUNCTION_CALL");
  engine.dispose();
});

test("blocks unauthorized calls including nested arguments and sanitizes errors", async () => {
  let prohibitedExecutions = 0;
  const prohibited = () => ++prohibitedExecutions;
  const { engine, messages } = setup([
    {
      name: "localOnly",
      args: z.object({}),
      returnType: "number",
      execute: prohibited,
    },
    {
      name: "tapOnly",
      args: z.object({}),
      returnType: "number",
      requiresUserActivation: true,
      execute: prohibited,
    },
    {
      name: "declarationOnly",
      args: z.object({}),
      returnType: "number",
      allowedCallers: "agentOnly",
    },
    {
      name: "read",
      args: z.object({ value: z.number() }),
      returnType: "number",
      allowedCallers: "agentOnly",
      execute: ({ value }) => value,
    },
    {
      name: "wrongResult",
      args: z.object({}),
      returnType: "number",
      allowedCallers: "agentOnly",
      execute: () => "private result",
    },
    {
      name: "throws",
      args: z.object({}),
      returnType: "number",
      allowedCallers: "agentOnly",
      execute: async () => {
        throw new Error("private exception");
      },
    },
  ]);
  const invalid = [
    request("local", "localOnly", {}),
    request("tap", "tapOnly", {}),
    request("missing", "unregistered", {}),
    request("declaration", "declarationOnly", {}),
    request("args", "read", { value: "private input" }),
    request("nested", "read", { value: { "@call": "tapOnly" } }),
  ];
  for (const message of invalid) apply(engine, message);
  apply(engine, request("result", "wrongResult", {}));
  apply(engine, request("throws", "throws", {}));
  await settle();

  const responses = new Map(
    getResponses(messages).map((item) => [
      item.functionCallId,
      item.error.code,
    ]),
  );
  assert.equal(responses.size, 8);
  for (const { callRendererFunction } of invalid) {
    assert.equal(
      responses.get(callRendererFunction.functionCallId),
      "INVALID_FUNCTION_CALL",
    );
  }
  assert.equal(responses.get("result"), "EXECUTION_ERROR");
  assert.equal(responses.get("throws"), "EXECUTION_ERROR");
  assert.equal(prohibitedExecutions, 0);
  assert.doesNotMatch(JSON.stringify(messages), /private/);
  assert.equal(engine.getErrors().length, 8);
  engine.dispose();
});

test("returns a top-level correlated error for a malformed call envelope", async () => {
  const { engine, messages } = setup([]);
  const malformed = request("malformed", "read", {});
  delete malformed.callRendererFunction.callFunction.catalogId;
  assert.equal(validateAgent(malformed), false);
  engine.applyMessage(malformed);
  await settle();
  assert.equal(messages.length, 1);
  assert.equal(validateRenderer(messages[0]), true);
  assert.equal(messages[0].error.functionCallId, "malformed");
  assert.equal(messages[0].error.code, "INVALID_FUNCTION_CALL");
  engine.dispose();
});
