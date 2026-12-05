import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { z as oldZod } from "zod/v3";
import { createA2UIEngine as createCurrent } from "a2ui-react-native-renderer";
import { createA2UIEngine as createLegacy } from "a2ui-react-native-renderer/v0_9";

for (const version of ["v0.9", "v0.9.1", "1.0"]) {
  test(`${version}: reject an oversized invalid component list before wire validation`, () => {
    const catalog = {
      id: "urn:test:component-limit",
      components: {
        Text: { schema: z.object({ text: z.string() }), presenter: () => null },
      },
      functions: [],
    };
    const engine = (version === "1.0" ? createCurrent : createLegacy)({
      catalogs: [catalog],
      limits: { maxComponentsPerSurface: 2 },
    });
    try {
      engine.applyMessage({
        version,
        createSurface: { surfaceId: "main", catalogId: catalog.id },
      });
      const before = engine.getSurface("main");
      engine.applyMessage({
        version,
        updateComponents: {
          surfaceId: "main",
          components: Array(1000).fill(null),
        },
      });
      assert.equal(engine.getErrors().at(-1)?.code, "RESOURCE_LIMIT_EXCEEDED");
      assert.equal(engine.getErrors().at(-1)?.surfaceId, "main");
      assert.equal(
        engine.getErrors().at(-1)?.path,
        "/updateComponents/components",
      );
      assert.equal(engine.getSurface("main"), before);
      engine.applyMessage({
        version,
        updateComponents: {
          surfaceId: "main",
          components: [{ id: "root", component: "Text", text: "Recovered" }],
        },
      });
      assert.equal(
        engine.getSurface("main").components.root.props.text,
        "Recovered",
      );
    } finally {
      engine.dispose();
    }
  });

  test(`${version}: reject a collection over its schema maximum before parsing elements`, () => {
    let elementsParsed = 0;
    const catalog = {
      id: "urn:test:bounded-collections",
      components: {
        Text: {
          schema: z.object({
            values: z
              .array(
                z.preprocess((value) => {
                  elementsParsed++;
                  return value;
                }, z.string()),
              )
              .max(2),
          }),
          presenter: () => null,
        },
      },
      functions: [],
    };
    const engine = (version === "1.0" ? createCurrent : createLegacy)({
      catalogs: [catalog],
    });
    try {
      engine.applyMessage({
        version,
        createSurface: { surfaceId: "main", catalogId: catalog.id },
      });
      engine.applyMessage({
        version,
        updateComponents: {
          surfaceId: "main",
          components: [
            { id: "root", component: "Text", values: Array(1000).fill(42) },
          ],
        },
      });
      assert.equal(elementsParsed, 0);
      assert.equal(engine.getErrors().at(-1)?.code, "INVALID_COMPONENT_PROPS");
      assert.equal(engine.getSurface("main").components.root, undefined);
    } finally {
      engine.dispose();
    }
  });
}

test("1.0: reject oversized inline components without reserving the surface ID", () => {
  const catalog = {
    id: "urn:test:inline-limit",
    components: {
      Text: { schema: z.object({ text: z.string() }), presenter: () => null },
    },
    functions: [],
  };
  const engine = createCurrent({
    catalogs: [catalog],
    limits: { maxComponentsPerSurface: 2 },
  });
  try {
    engine.applyMessage({
      version: "1.0",
      createSurface: {
        surfaceId: "main",
        catalogId: catalog.id,
        components: Array(1000).fill(null),
      },
    });
    assert.equal(engine.getErrors()[0].code, "RESOURCE_LIMIT_EXCEEDED");
    assert.equal(engine.getErrors()[0].path, "/createSurface/components");
    assert.equal(engine.getSurface("main"), undefined);
    engine.applyMessage({
      version: "1.0",
      createSurface: {
        surfaceId: "main",
        catalogId: catalog.id,
        components: [{ id: "root", component: "Text", text: "Recovered" }],
      },
    });
    assert.equal(
      engine.getSurface("main").components.root.props.text,
      "Recovered",
    );
  } finally {
    engine.dispose();
  }
});

test("an oversized message from another protocol still reports UNSUPPORTED_VERSION", () => {
  const catalog = {
    id: "urn:test:version",
    components: { Text: { schema: z.object({}), presenter: () => null } },
    functions: [],
  };
  for (const [create, version] of [
    [createCurrent, "v0.9"],
    [createLegacy, "1.0"],
  ]) {
    const engine = create({
      catalogs: [catalog],
      limits: { maxComponentsPerSurface: 2 },
    });
    try {
      engine.applyMessage({
        version,
        updateComponents: {
          surfaceId: "main",
          components: Array(1000).fill(null),
        },
      });
      assert.equal(engine.getErrors()[0].code, "UNSUPPORTED_VERSION");
    } finally {
      engine.dispose();
    }
  }
});

test("1.0: bounded renderer-function arguments fail before element parsing or execution", async () => {
  let parsed = 0,
    executed = 0;
  const messages = [];
  const engine = createCurrent({
    catalogs: [
      {
        id: "urn:test:function-limit",
        components: { Text: { schema: z.object({}), presenter: () => null } },
        functions: [
          {
            name: "save",
            allowedCallers: "agentOnly",
            returnType: "void",
            args: z.object({
              values: z
                .array(
                  z.preprocess((value) => {
                    parsed++;
                    return value;
                  }, z.string()),
                )
                .max(2),
            }),
            execute: () => {
              executed++;
            },
          },
        ],
      },
    ],
    onRendererMessage: (message) => {
      messages.push(message);
    },
  });
  try {
    engine.applyMessage({
      version: "1.0",
      callRendererFunction: {
        functionCallId: "bounded",
        callFunction: {
          "@call": "save",
          catalogId: "urn:test:function-limit",
          args: { values: Array(1000).fill(42) },
        },
      },
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(parsed, 0);
    assert.equal(executed, 0);
    assert.equal(
      messages[0]?.rendererFunctionResponse?.error?.code,
      "INVALID_FUNCTION_CALL",
    );
    assert.equal(
      messages[0]?.rendererFunctionResponse?.functionCallId,
      "bounded",
    );
  } finally {
    engine.dispose();
  }
});

for (const [name, create] of [
  ["current", createCurrent],
  ["legacy", createLegacy],
]) {
  for (const field of ["component", "arguments"]) {
    test(`${name}: reject Zod 3 schemas even when catalog helpers are bypassed (${field})`, () => {
      const schema = oldZod.object({ text: oldZod.string() });
      const catalog = {
        id: "urn:test:old-schema",
        components: {
          Text: {
            schema: field === "component" ? schema : z.object({}),
            presenter: () => null,
          },
        },
        functions:
          field === "arguments"
            ? [
                {
                  name: "old",
                  args: schema,
                  execute: () => "",
                  returns: "string",
                  returnType: "string",
                },
              ]
            : [],
      };
      assert.throws(
        () => create({ catalogs: [catalog] }),
        /Zod 4 object schema/,
      );
    });
  }
}

test("legacy: reject a Zod 3 theme schema when catalog helpers are bypassed", () => {
  assert.throws(
    () =>
      createLegacy({
        catalogs: [
          {
            id: "urn:test:old-theme",
            themeSchema: oldZod.object({}),
            components: {
              Text: { schema: z.object({}), presenter: () => null },
            },
            functions: [],
          },
        ],
      }),
    /Zod 4 object schema/,
  );
});
