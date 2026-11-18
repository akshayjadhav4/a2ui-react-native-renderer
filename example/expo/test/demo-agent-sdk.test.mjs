import assert from "node:assert/strict";
import test from "node:test";

import { createA2UIEngine } from "../../../lib/module/protocol/v1_0/core.js";
import { createBindingRules } from "../../../lib/module/protocol/v1_0/bindings.js";
import { resolvePresenterProps } from "../../../lib/module/rendering/resolveProps.js";
import { createA2uiProcessor } from "../src/agent/a2ui-processor.mjs";
import {
  PLAYGROUND_CATALOG_ID,
  basicComponentDescriptions,
  playgroundSchemas,
} from "../src/agent/playground-catalog.mjs";

const create = {
  version: "1.0",
  createSurface: {
    surfaceId: "demo",
    catalogId: PLAYGROUND_CATALOG_ID,
    components: [
      { id: "root", component: "Column", children: ["field"] },
      {
        id: "field",
        component: "TextField",
        label: "Name",
        value: { "@path": "/preference" },
      },
    ],
    dataModel: { preference: "First value" },
  },
};
const update = {
  version: "1.0",
  updateDataModel: {
    surfaceId: "demo",
    path: "/preference",
    value: "Second value",
  },
};

const operations = (parts) =>
  parts.flatMap((part) => (part.type === "a2ui" ? part.a2ui : []));

test("the official agent SDK generates a catalog prompt and streams operations the renderer accepts", () => {
  const processor = createA2uiProcessor();
  assert.match(processor.promptSnippet, /<a2ui-json>/);
  assert.ok(processor.promptSnippet.includes(PLAYGROUND_CATALOG_ID));
  for (const description of Object.values(basicComponentDescriptions)) {
    assert.ok(processor.promptSnippet.includes(description), description);
  }
  assert.doesNotMatch(processor.promptSnippet, /"(?:Image|Table|PlaceMap)"/);

  const engine = createA2UIEngine({
    catalogs: [
      {
        id: PLAYGROUND_CATALOG_ID,
        components: Object.fromEntries(
          Object.entries(playgroundSchemas).map(([name, schema]) => [
            name,
            { schema },
          ]),
        ),
      },
    ],
  });
  try {
    const stream = processor.openStream();
    const first = JSON.stringify(create);
    assert.deepEqual(
      operations(stream.feed("<a2ui-json>[" + first.slice(0, 45))),
      [],
    );
    const emitted = operations(stream.feed(first.slice(45) + ","));
    assert.deepEqual(emitted, [create]);
    engine.applyMessage(emitted[0]);
    assert.equal(engine.getSurface("demo").dataModel.preference, "First value");

    const later = operations(stream.feed(JSON.stringify(update)));
    assert.deepEqual(later, [update]);
    engine.applyMessage(later[0]);
    assert.equal(
      engine.getSurface("demo").dataModel.preference,
      "Second value",
    );
    assert.deepEqual(operations(stream.feed("]</a2ui-json>")), []);
    assert.deepEqual(operations(stream.close()), []);
    assert.deepEqual(engine.getErrors(), []);
  } finally {
    engine.dispose();
  }
});

test("the official agent SDK rejects unknown components and truncated Direct JSON", () => {
  const processor = createA2uiProcessor();
  const unknown = structuredClone(create);
  unknown.createSurface.components[1].component = "Unregistered";

  const stream = processor.openStream();
  assert.throws(() => {
    assert.deepEqual(operations(stream.feed("<a2ui-json>[")), []);
    assert.deepEqual(operations(stream.feed(JSON.stringify(unknown))), []);
    stream.feed("]</a2ui-json>");
    stream.close();
  }, /Unknown component type 'Unregistered'/);

  const truncated = processor.openStream();
  assert.deepEqual(operations(truncated.feed('<a2ui-json>[{"version":')), []);
  assert.throws(() => truncated.close(), /ended inside/i);
});

test("the Gemini catalog accepts all non-media Basic components in one surface", () => {
  const layout = {
    version: "1.0",
    createSurface: {
      surfaceId: "catalog_sample",
      catalogId: PLAYGROUND_CATALOG_ID,
      dataModel: {
        name: "",
        checked: false,
        choices: [],
        volume: 50,
        date: "",
      },
      components: [
        {
          id: "root",
          component: "Column",
          children: ["card", "divider", "tabs", "modal"],
        },
        { id: "card", component: "Card", child: "row" },
        {
          id: "row",
          component: "Row",
          justify: "spaceBetween",
          align: "center",
          children: ["icon", "body"],
        },
        { id: "icon", component: "Icon", name: "check" },
        { id: "body", component: "Text", text: "Trip planner", weight: 1 },
        { id: "divider", component: "Divider", axis: "horizontal" },
        {
          id: "tabs",
          component: "Tabs",
          tabs: [
            { title: "Form", child: "form" },
            { title: "Plan details", child: "details" },
          ],
        },
        {
          id: "details",
          component: "Text",
          text: "## Trip details",
        },
        {
          id: "form",
          component: "List",
          direction: "vertical",
          children: ["name", "check", "choice", "slider", "date", "submit"],
        },
        {
          id: "name",
          component: "TextField",
          label: "Name",
          placeholder: "Name",
          value: { "@path": "/name" },
        },
        {
          id: "check",
          component: "CheckBox",
          label: "Ready",
          value: { "@path": "/checked" },
        },
        {
          id: "choice",
          component: "ChoicePicker",
          variant: "multipleSelection",
          options: [{ label: "Museum", value: "museum" }],
          value: { "@path": "/choices" },
        },
        {
          id: "slider",
          component: "Slider",
          min: 0,
          max: 100,
          steps: 10,
          value: { "@path": "/volume" },
        },
        {
          id: "date",
          component: "DateTimeInput",
          enableDate: true,
          value: { "@path": "/date" },
        },
        {
          id: "submit",
          component: "Button",
          child: "submit_label",
          variant: "primary",
          action: { event: { name: "submit" } },
        },
        { id: "submit_label", component: "Text", text: "Submit" },
        {
          id: "modal",
          component: "Modal",
          trigger: "more",
          content: "more_details",
        },
        { id: "more", component: "Text", text: "More details" },
        {
          id: "more_details",
          component: "Text",
          text: "Saturday museum visit",
        },
      ],
    },
  };
  const engine = createA2UIEngine({
    catalogs: [
      {
        id: PLAYGROUND_CATALOG_ID,
        components: Object.fromEntries(
          Object.entries(playgroundSchemas).map(([name, schema]) => [
            name,
            { schema },
          ]),
        ),
      },
    ],
  });
  try {
    const stream = createA2uiProcessor().openStream();
    const parsed = operations(
      stream.feed(`<a2ui-json>${JSON.stringify([layout])}</a2ui-json>`),
    );
    assert.deepEqual(parsed, [layout]);
    engine.applyMessage(parsed[0]);
    assert.deepEqual(
      Object.keys(engine.getSurface("catalog_sample").components),
      layout.createSurface.components.map(({ id }) => id),
    );
    assert.deepEqual(engine.getErrors(), []);
    const surface = engine.getSurface("catalog_sample");
    for (const [id, name, before, after] of [
      ["check", "CheckBox", false, true],
      ["choice", "ChoicePicker", [], ["museum"]],
      ["slider", "Slider", 50, 70],
      ["date", "DateTimeInput", "", "2026-04-18"],
    ]) {
      const writes = [];
      const props = resolvePresenterProps(
        playgroundSchemas[name],
        surface.components[id].props,
        surface.dataModel,
        "",
        (write) => writes.push(write.value),
        createBindingRules(
          () => () => assert.fail("Unexpected function invocation"),
        ),
      );
      assert.deepEqual(props.value, before);
      props.setValue(after);
      assert.deepEqual(writes, [after]);
    }
  } finally {
    engine.dispose();
  }
});
