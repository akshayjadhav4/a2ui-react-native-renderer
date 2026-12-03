import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { createA2UIEngine as createLegacyEngine } from "a2ui-react-native-renderer/v0_9";
import { exportA2UICatalogSchema } from "../../../lib/module/catalog-schema.js";
import { A2UISurfaceContent } from "../../../lib/module/react/A2UISurface.js";
import { createA2UIEngine } from "../../../lib/module/protocol/v1_0/core.js";
import { exportCatalogSchema as exportV1Catalog } from "../../../lib/module/protocol/v1_0/exportCatalogSchema.js";
import { createReplayFollowup } from "../src/replay/shortlist-fixture.mjs";
import {
  replayAvailability,
  replayFunctions,
} from "../src/replay/replay-functions.mjs";
import {
  parseReplayFixture,
  streamRestaurantDemo,
} from "../src/replay/stream-restaurant-demo.mjs";
import {
  legacyReplaySchemas,
  PLACE_CATALOG_ID,
  replayTheme,
  REPLAY_CATALOG_ID,
  replaySchemas,
} from "../src/replay/contract.mjs";

function readReplayFixture(version) {
  return parseReplayFixture(
    readFileSync(
      new URL(
        `../src/replay/fixtures/restaurant-${version.replace(/^v/, "")}.a2ui.jsonl`,
        import.meta.url,
      ),
      "utf8",
    ),
  );
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const catalog = {
  id: REPLAY_CATALOG_ID,
  functions: replayFunctions,
  components: {
    Column: {
      schema: replaySchemas.Column,
      presenter: ({ props, renderChild }) =>
        React.createElement(
          "column",
          null,
          props.children.map((child) => renderChild(child.id, child.basePath)),
        ),
    },
    PlaceList: {
      schema: replaySchemas.PlaceList,
      presenter: ({ props, renderChild }) =>
        React.createElement(
          "column",
          null,
          props.children.map((child) => renderChild(child.id, child.basePath)),
        ),
    },
    PlaceMap: {
      schema: replaySchemas.PlaceMap,
      presenter: ({ props }) =>
        React.createElement("map", {
          selection: props.selectedPlaceId,
          onSelect: props.setSelectedPlaceId,
        }),
    },
    Preference: {
      schema: replaySchemas.Preference,
      presenter: ({ props }) =>
        React.createElement("preference", { onEdit: props.setValue }),
    },
    Card: {
      checkable: true,
      schema: replaySchemas.Card,
      presenter: ({ props, dispatch, validation, accessibility }) =>
        React.createElement(
          "card",
          {
            description: props.description,
            validation,
            accessibility,
            selected: props.selectedPlaceId === props.placeId,
            onChoose: () => dispatch(props.action),
          },
          props.name,
        ),
    },
  },
};

test("Replay mounts the first card and reset retires the pending update", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const makeRun = (runId) => {
    const messages = [];
    const engine = createA2UIEngine({
      catalogs: [
        catalog,
        {
          id: PLACE_CATALOG_ID,
          components: { PlaceMap: catalog.components.PlaceMap },
        },
      ],
      onRendererMessage(message) {
        if ("callAgentFunction" in message) {
          engine.applyMessage(replayAvailability(message.callAgentFunction));
        } else messages.push(message);
      },
    });
    const controller = new AbortController();
    const operations = [];
    let markdown = "";
    const done = streamRestaurantDemo({
      surfaceId: runId,
      operations: readReplayFixture("1.0"),
      signal: controller.signal,
      appendText: (text) => {
        markdown += text;
      },
      applyOperation: (operation) => {
        operations.push(operation);
        engine.applyMessage(operation);
      },
    });
    return {
      engine,
      controller,
      done,
      operations,
      messages,
      runId,
      text: () => markdown,
    };
  };

  const first = makeRun("first");
  let next;
  let view;
  const cards = () =>
    view.root.findAllByType("card").map((card) => card.children[0]);
  const surface = ({ engine, runId }) =>
    React.createElement(A2UISurfaceContent, { engine, surfaceId: runId });

  try {
    await act(() => {
      view = TestRenderer.create(surface(first));
    });
    assert.deepEqual(cards(), ["1. Juniper Table"]);
    t.mock.timers.tick(1000);
    first.controller.abort();

    next = makeRun("second");
    await act(() => {
      view.update(surface(next));
      first.engine.dispose();
    });
    await first.done;
    await act(() => t.mock.timers.tick(1000));
    assert.equal(first.operations.length, 1);
    assert.deepEqual(cards(), ["1. Juniper Table"]);

    await act(async () => {
      t.mock.timers.tick(1000);
      await next.done;
    });
    assert.match(next.text(), /sample prices per person/);
    assert.deepEqual(cards(), ["1. Juniper Table", "2. Little Tamarind"]);
    const edit = (text) =>
      act(() => view.root.findByType("preference").props.onEdit(text));
    const secondCard = () => view.root.findAllByType("card")[1].props;
    assert.equal(secondCard().accessibility.label, "Choose Little Tamarind");
    await edit(" ");
    assert.equal(secondCard().validation.isValid, false);
    await edit("Hi");
    assert.equal(secondCard().validation.isValid, true);
    assert.ok(
      secondCard().validation.results.some(
        ({ severity, valid }) => severity === "warning" && !valid,
      ),
    );
    await edit("Outdoor seating");
    assert.equal(secondCard().validation.isValid, false);
    assert.ok(
      secondCard().validation.results.some(({ message }) =>
        message?.includes("no outdoor tables"),
      ),
    );
    await act(() =>
      view.root.findByType("preference").props.onEdit("Quiet table"),
    );
    await act(() => view.root.findByType("map").props.onSelect("tamarind"));
    assert.equal(view.root.findAllByType("card")[1].props.selected, true);
    await act(() => view.root.findAllByType("card")[1].props.onChoose());
    const { action } = next.messages.find((message) => message.action);
    assert.deepEqual(action.context, {
      placeId: "tamarind",
      preference: "Quiet table",
    });

    await act(() => {
      const operations = createReplayFollowup(
        "followup",
        next.engine.getSurface(next.runId).dataModel,
        action.context.placeId,
        action.context.preference,
        "1.0",
      );
      for (const operation of operations) next.engine.applyMessage(operation);
      view.update(
        React.createElement(
          React.Fragment,
          null,
          surface(next),
          surface({ engine: next.engine, runId: "followup" }),
        ),
      );
    });
    const followup = view.root.findAllByType("card")[2];
    assert.equal(followup.children[0], "You chose Little Tamarind");
    assert.equal(followup.props.description, "Preference noted: Quiet table");
    assert.deepEqual(
      next.engine.getRendererCapabilities()["1.0"].supportedCatalogIds,
      [REPLAY_CATALOG_ID, PLACE_CATALOG_ID],
    );
    const model = next.engine.getRendererDataModel([next.runId, "followup"]);
    assert.equal(model.surfaces[next.runId].preference, "Quiet table");
    assert.equal(model.surfaces.followup, undefined);
    assert.equal(
      next.engine.getSurface(next.runId).metadata.extensions.replayScenario,
      "bandra",
    );
    assert.equal(
      next.engine.getSurface(next.runId).components.map.catalogId,
      PLACE_CATALOG_ID,
    );
    await act(() =>
      next.engine.applyMessage({
        version: "1.0",
        callRendererFunction: {
          functionCallId: "preference",
          surfaceId: next.runId,
          callFunction: {
            "@call": "describePreference",
            catalogId: REPLAY_CATALOG_ID,
            args: { text: " Quiet table " },
          },
        },
      }),
    );
    assert.deepEqual(
      next.messages.find((message) => message.rendererFunctionResponse)
        ?.rendererFunctionResponse,
      { functionCallId: "preference", value: "Quiet table" },
    );
    await act(() =>
      next.engine.applyMessage({
        version: "1.0",
        deleteSurface: { surfaceId: "followup" },
      }),
    );
    assert.deepEqual(cards(), ["1. Juniper Table", "2. Little Tamarind"]);
    assert.deepEqual(next.engine.getErrors(), []);
  } finally {
    first.controller.abort();
    next?.controller.abort();
    await act(() => view?.unmount());
    first.engine.dispose();
    next?.engine.dispose();
  }
});

for (const version of ["v0.9", "v0.9.1"]) {
  test(`Replay streams and shares opted-in edits using ${version}`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const actions = [];
    const engine = createLegacyEngine({
      catalogs: [
        {
          ...catalog,
          themeSchema: replayTheme,
          components: Object.fromEntries(
            Object.entries(legacyReplaySchemas).map(([name, schema]) => [
              name,
              { ...catalog.components[name], schema },
            ]),
          ),
        },
      ],
      onAction: (action) => actions.push(action),
    });
    const controller = new AbortController();
    const done = streamRestaurantDemo({
      surfaceId: "shortlist",
      operations: readReplayFixture(version),
      signal: controller.signal,
      appendText: () => {},
      applyOperation: (operation) => engine.applyMessage(operation),
    });
    let view;
    try {
      await act(() => {
        view = TestRenderer.create(
          React.createElement(A2UISurfaceContent, {
            engine,
            surfaceId: "shortlist",
          }),
        );
      });
      assert.equal(
        view.root.findByType("card").children[0],
        "1. Juniper Table",
      );
      await act(async () => {
        t.mock.timers.runAll();
        await done;
      });
      await act(() =>
        view.root.findByType("preference").props.onEdit("Quiet table"),
      );
      await act(() => view.root.findByType("map").props.onSelect("tamarind"));
      const card = view.root.findAllByType("card")[1];
      assert.equal(card.props.selected, true);
      await act(() => card.props.onChoose());
      assert.deepEqual(actions[0].context, {
        placeId: "tamarind",
        preference: "Quiet table",
      });
      assert.equal(engine.getSurface("shortlist").version, version);
      assert.equal(engine.getSurface("shortlist").theme.cardAccent, "#7152B5");
      assert.equal(
        engine.getClientDataModel(["shortlist"]).surfaces.shortlist.preference,
        "Quiet table",
      );
      assert.deepEqual(engine.getErrors(), []);
    } finally {
      controller.abort();
      await act(() => view?.unmount());
      engine.dispose();
    }
  });
}

test("Replay wire fixtures validate against the pinned protocol schemas", () => {
  for (const [fixtureVersion, version] of [
    ["v0_9", "v0.9"],
    ["v0_9_1", "v0.9.1"],
    ["v1_0", "1.0"],
  ]) {
    const read = (name) =>
      JSON.parse(
        readFileSync(
          new URL(
            `../../../test/fixtures/a2ui/${fixtureVersion}/${name}.json`,
            import.meta.url,
          ),
          "utf8",
        ),
      );
    const ajv = new Ajv2020({ strict: false, validateFormats: false });
    ajv.addSchema(read("common_types"));
    const isV1 = version === "1.0";
    const wire = read(isV1 ? "agent_to_renderer" : "server_to_client");
    const document = isV1
      ? exportV1Catalog(catalog)
      : exportA2UICatalogSchema({
          id: REPLAY_CATALOG_ID,
          components: Object.fromEntries(
            Object.entries(legacyReplaySchemas).map(([name, schema]) => [
              name,
              { schema },
            ]),
          ),
          functions: [],
          themeSchema: replayTheme,
        });
    ajv.addSchema(
      { ...document, $id: undefined },
      `https://a2ui.org/specification/${isV1 ? "v1_0" : "v0_9"}/catalog.json`,
    );
    const validate = ajv.compile(wire);
    const operations = readReplayFixture(version);
    const followup = createReplayFollowup(
      "followup",
      { places: operations.at(-1).updateDataModel.value },
      "juniper",
      "Quiet table",
      version,
    );
    assert.notEqual(followup.length, 0);
    for (const message of [...operations, ...followup]) {
      assert.equal(message.version, version);
      assert.equal(validate(message), true, ajv.errorsText(validate.errors));
    }
  }
});
