import assert from "node:assert/strict";
import test from "node:test";

import { createA2UIV1Engine } from "../../lib/module/protocol/v1_0/core.js";

function createEngine(dataModel, limits) {
  const engine = createA2UIV1Engine({
    catalogs: [{ id: "example", components: {}, functions: [] }],
    limits,
  });
  engine.applyMessage({
    version: "1.0",
    createSurface: { surfaceId: "main", dataModel },
  });
  return engine;
}

function update(engine, fields) {
  engine.applyMessage({
    version: "1.0",
    updateDataModel: { surfaceId: "main", ...fields },
  });
}

test("1.0 replaces the root and updates escaped nested pointers immutably", () => {
  const engine = createEngine({ old: true });
  const observed = [];
  engine.subscribeSurface("main", () =>
    observed.push(engine.getSurface("main")),
  );
  const initial = engine.getSurface("main");
  const value = { "a/b": { "~": "old", "": true }, sibling: { kept: true } };
  update(engine, { value });
  value.sibling.kept = false;
  const replaced = engine.getSurface("main");
  assert.equal(replaced.dataModel.sibling.kept, true);
  assert.ok(Object.isFrozen(replaced.dataModel.sibling));
  update(engine, { path: "/a~1b/~0", value: "new" });
  update(engine, { path: "/a~1b/", value: false });
  const latest = engine.getSurface("main");
  assert.deepEqual(latest.dataModel, {
    "a/b": { "~": "new", "": false },
    sibling: { kept: true },
  });
  assert.equal(latest.dataModel.sibling, replaced.dataModel.sibling);
  assert.equal(latest.components, initial.components);
  assert.deepEqual(
    observed.map((surface) => surface.revision),
    [2, 3, 4],
  );
});

test("1.0 null removes a key, leaves array indices stable, and clears the root", () => {
  const engine = createEngine({
    user: { name: "Ada", temporary: true },
    items: ["a", "b", "c"],
  });
  update(engine, { path: "/user/temporary", value: null });
  assert.deepEqual(engine.getSurface("main").dataModel.user, { name: "Ada" });
  update(engine, { path: "/items/1", value: null });
  const accepted = engine.getSurface("main");
  assert.deepEqual(accepted.dataModel.items, ["a", undefined, "c"]);
  update(engine, { path: "/items/500", value: null });
  update(engine, { path: "/missing/child", value: null });
  assert.equal(engine.getSurface("main"), accepted);
  update(engine, { value: null });
  assert.deepEqual(engine.getSurface("main").dataModel, {});
  update(engine, { value: { item: null } });
  assert.deepEqual(engine.getSurface("main").dataModel, { item: null });
  update(engine, { path: "/", value: null });
  assert.deepEqual(engine.getSurface("main").dataModel, {});
});

test("invalid pointers, values and oversized updates preserve the accepted snapshot", () => {
  const engine = createEngine(
    { items: ["a"], count: 1 },
    { maxDataModelBytes: 64 },
  );
  const accepted = engine.getSurface("main");
  const cyclic = {};
  cyclic.self = cyclic;
  for (const [fields, code, path] of [
    [{ path: "relative", value: 1 }, "BINDING_ERROR", "/updateDataModel/path"],
    [
      { path: "/bad~2escape", value: null },
      "BINDING_ERROR",
      "/updateDataModel/path",
    ],
    [
      { path: "/items/length", value: null },
      "BINDING_ERROR",
      "/updateDataModel/path",
    ],
    [
      { path: "/count/key", value: 1 },
      "BINDING_ERROR",
      "/updateDataModel/path",
    ],
    [{ value: cyclic }, "INVALID_MESSAGE", "/updateDataModel/value"],
    [
      { path: "/items/1000000000", value: true },
      "RESOURCE_LIMIT_EXCEEDED",
      "/updateDataModel/value",
    ],
    [
      { path: "/oversized", value: "x".repeat(64) },
      "RESOURCE_LIMIT_EXCEEDED",
      "/updateDataModel/value",
    ],
  ]) {
    update(engine, fields);
    assert.equal(engine.getSurface("main"), accepted);
    const error = engine.getErrors().at(-1);
    assert.equal(error.code, code);
    assert.equal(error.path, path);
  }
  update(engine, { path: "/count", value: 2 });
  assert.equal(engine.getSurface("main").dataModel.count, 2);
});

test("a 1.0 data update requires an existing surface", () => {
  const engine = createEngine({});
  update(engine, { surfaceId: "missing", value: {} });
  assert.equal(engine.getSurface("missing"), undefined);
  assert.equal(engine.getErrors().at(-1).surfaceId, "missing");
});
