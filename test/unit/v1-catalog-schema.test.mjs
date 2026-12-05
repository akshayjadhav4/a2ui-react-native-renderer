import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import { z } from "zod";

import { exportA2UIV1CatalogSchema } from "../../lib/module/catalog-schema.js";
import {
  ChildListSchema,
  ComponentIdSchema,
  DynamicStringSchema as LegacyDynamicStringSchema,
} from "../../lib/module/protocol/v0_9/commonSchemas.js";
import { ActionSchema } from "../../lib/module/protocol/v1_0/actions.js";
import {
  DynamicNumberSchema,
  DynamicStringSchema,
} from "../../lib/module/protocol/v1_0/bindings.js";

const common = "common_types.json#/$defs/";
const catalogId = "urn:example:catalog";

function catalogWith(schema, metadata = {}) {
  return {
    id: catalogId,
    components: { Card: { schema, presenter: () => null, ...metadata } },
  };
}

function compileAgainstProtocol(catalog) {
  function load(name) {
    return JSON.parse(
      readFileSync(
        new URL(`../fixtures/a2ui/v1_0/${name}.json`, import.meta.url),
      ),
    );
  }
  const ajv = new Ajv2020({ strict: false, validateFormats: false });
  const agent = load("agent_to_renderer");
  ajv.addSchema(load("common_types"));
  ajv.addSchema(catalog, new URL("catalog.json", agent.$id).href);
  const validateCatalog = ajv.compile(load("catalog_definition"));
  assert.equal(
    validateCatalog(catalog),
    true,
    ajv.errorsText(validateCatalog.errors),
  );
  return ajv.compile(agent);
}

test("exports a detached component catalog compatible with the 1.0 message schema", () => {
  const allowedParents = ["Surface", "Panel"];
  const allowedChildren = ["OtherCatalogButton"];
  const source = {
    ...catalogWith(
      z
        .object({
          title: DynamicStringSchema,
          catalogId: z.string().optional(),
          children: ChildListSchema,
          header: ComponentIdSchema.optional(),
          onSelect: ActionSchema.optional(),
          style: z.object({ opacity: z.number().min(0).max(1) }).strict(),
        })
        .strict(),
      {
        allowedParents,
        allowedChildren,
        description: "Product card",
        checkable: true,
      },
    ),
    instructions: "Use this card for product details.",
  };
  const document = exportA2UIV1CatalogSchema(source);
  assert.equal(document.protocolVersion, "1.0");
  assert.equal(document.catalogId, catalogId);
  assert.equal(document.instructions, source.instructions);
  const card = document.components.Card;
  assert.equal(card.description, "Product card");
  assert.deepEqual(card.allowedParents, ["Surface", "Panel"]);
  assert.deepEqual(card.allowedChildren, ["OtherCatalogButton"]);
  assert.equal(Object.hasOwn(card, "presenter"), false);
  assert.equal(card.properties.title.$ref, `${common}DynamicString`);
  assert.equal(card.properties.children.$ref, `${common}ChildList`);
  assert.equal(card.properties.header.$ref, `${common}ComponentId`);
  assert.equal(card.properties.onSelect.$ref, `${common}Action`);
  assert.equal(document.$defs.anyFunction, false);
  assert.deepEqual(JSON.parse(JSON.stringify(document)), document);
  allowedParents.push("OtherPanel");
  card.allowedChildren.push("AnotherChild");
  assert.deepEqual(card.allowedParents, ["Surface", "Panel"]);
  assert.deepEqual(allowedChildren, ["OtherCatalogButton"]);

  const validate = compileAgainstProtocol(document);
  const component = {
    id: "root",
    component: "Card",
    "@catalogId": catalogId,
    "@accessibility": { label: "Details" },
    "@checks": [{ condition: { "@path": "/valid" } }],
    title: { "@path": "/title" },
    catalogId: "ordinary property",
    children: [],
    onSelect: { event: { name: "select" } },
    style: { opacity: 0.5 },
  };
  function message(props) {
    return {
      version: "1.0",
      createSurface: { surfaceId: "s", components: [props] },
    };
  }
  assert.equal(
    validate(message(component)),
    true,
    JSON.stringify(validate.errors),
  );
  assert.equal(
    validate(message({ ...component, title: { path: "/title" } })),
    false,
  );
  assert.equal(
    validate(message({ ...component, style: { opacity: 0.5, extra: true } })),
    false,
  );
  assert.equal(validate(message({ ...component, extra: true })), false);
});

test("exports function arguments and caller rules outside the wire properties", () => {
  const document = exportA2UIV1CatalogSchema({
    id: catalogId,
    components: {},
    functions: [
      {
        name: "validDiscount",
        args: z.object({ percent: DynamicNumberSchema }).strict(),
        returnType: "validationResult",
        allowedCallers: "rendererOrAgent",
      },
      {
        name: "shareProduct",
        args: z.object({ title: DynamicStringSchema.optional() }),
        returnType: "void",
        requiresUserActivation: true,
        execute: () => {},
      },
    ],
  });
  assert.equal(document.$defs.anyComponent, false);
  assert.deepEqual(document.functions.validDiscount.required, [
    "@call",
    "args",
  ]);
  assert.deepEqual(document.functions.shareProduct.required, ["@call"]);
  assert.equal(document.functions.validDiscount.returnType, "validationResult");
  assert.equal(
    document.functions.validDiscount.allowedCallers,
    "rendererOrAgent",
  );
  assert.equal(document.functions.shareProduct.returnType, "void");
  assert.equal(document.functions.shareProduct.allowedCallers, "rendererOnly");
  assert.equal(document.functions.shareProduct.requiresUserActivation, true);
  assert.equal(
    Object.hasOwn(document.functions.shareProduct, "execute"),
    false,
  );

  const validate = compileAgainstProtocol(document);
  function message(callFunction) {
    return {
      version: "1.0",
      callRendererFunction: { functionCallId: "verify1", callFunction },
    };
  }
  const call = { "@call": "validDiscount", catalogId, args: { percent: 25 } };
  assert.equal(validate(message(call)), true, JSON.stringify(validate.errors));
  assert.equal(
    validate(message({ ...call, args: { percent: { "@path": "/discount" } } })),
    true,
  );
  assert.equal(validate(message({ ...call, args: {} })), false);
  assert.equal(
    validate(message({ ...call, args: { percent: 25, extra: true } })),
    false,
  );
  assert.equal(validate(message({ ...call, returnType: "number" })), false);
});

test("checks catalog identifiers, placement lists and function declarations", () => {
  for (const name of ["Surface", "bad-name", "1Card", "@Card"]) {
    assert.throws(
      () =>
        exportA2UIV1CatalogSchema({
          id: catalogId,
          components: { [name]: { schema: z.object({}) } },
        }),
      /components\./,
    );
  }
  const unicodeCatalog = exportA2UIV1CatalogSchema({
    id: catalogId,
    components: { Café: { schema: z.object({ _label: z.string() }) } },
  });
  const validate = compileAgainstProtocol(unicodeCatalog);
  assert.equal(
    validate({
      version: "1.0",
      createSurface: {
        surfaceId: "s",
        components: [{ id: "root", component: "Café", _label: "OK" }],
      },
    }),
    true,
    JSON.stringify(validate.errors),
  );
  assert.throws(
    () =>
      exportA2UIV1CatalogSchema(
        catalogWith(z.object({}), { allowedChildren: ["Button", "Button"] }),
      ),
    /allowedChildren/,
  );
  assert.throws(
    () =>
      exportA2UIV1CatalogSchema(
        catalogWith(z.object({ "@metadata": z.string() })),
      ),
    /components\.Card\.@metadata/,
  );
  const definition = {
    name: "lookup",
    args: z.object({}),
    returnType: "string",
  };
  for (const [functions, pattern] of [
    [[definition, definition], /duplicate function "lookup"/],
    [[{ ...definition, returnType: "unknown" }], /returnType/],
    [[{ ...definition, allowedCallers: "remote" }], /allowedCallers/],
    [
      [
        {
          ...definition,
          allowedCallers: "agentOnly",
          requiresUserActivation: true,
        },
      ],
      /requiresUserActivation/,
    ],
  ]) {
    assert.throws(
      () =>
        exportA2UIV1CatalogSchema({ id: catalogId, components: {}, functions }),
      pattern,
    );
  }
});

test("rejects wrong-version and modified helpers and only emits references for marked schemas", () => {
  assert.throws(
    () =>
      exportA2UIV1CatalogSchema(
        catalogWith(
          z.object({
            nested: z.array(z.object({ title: LegacyDynamicStringSchema })),
          }),
        ),
      ),
    /0\.9 catalog schema at components\.Card\.nested\[\]\.title/,
  );
  assert.throws(
    () =>
      exportA2UIV1CatalogSchema(
        catalogWith(z.object({ action: ActionSchema.refine(() => false) })),
      ),
    /Unsupported catalog schema at components\.Card\.action/,
  );
  const document = exportA2UIV1CatalogSchema(
    catalogWith(
      z.object({
        note: z.string().describe("A2UI:DynamicString"),
        title: DynamicStringSchema.describe("Visible label").optional(),
      }),
    ),
  );
  assert.deepEqual(document.components.Card.properties.note, {
    type: "string",
    description: "A2UI:DynamicString",
  });
  assert.deepEqual(document.components.Card.properties.title, {
    $ref: `${common}DynamicString`,
    description: "Visible label",
  });
});
