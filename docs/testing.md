# Test Your Catalog and Surfaces

Examples use **A2UI 1.0** through the root import and `/testing` (also available
as `/v1` and `/v1/testing`). For **A2UI 0.9 and 0.9.1**, use `/v0_9` with
`/v0_9/testing`; see the [version-specific differences](#a2ui-09-and-091).

`createA2UITestHarness({ catalogs, limits?, functionTimeoutMs? })` uses the real
1.0 engine and records outbound messages. Bring your own assertions and mounting
tools; the package does not install a test runner or React testing framework.

## Headless Protocol Checks

The testing entry imports in plain Node. Keep the catalog supplied to a Node
test native-free too: share your app's schemas and attach test presenters,
rather than importing native components into Node without your usual transforms.

```ts
import assert from "node:assert/strict";
import { z } from "zod";
import { createA2UITestHarness } from "a2ui-react-native-renderer/testing";

const catalog = {
  id: "urn:test:catalog",
  components: {
    Text: { schema: z.object({ text: z.string() }), presenter: () => null },
  },
  functions: [],
};
const harness = createA2UITestHarness({ catalogs: [catalog] });

try {
  harness.engine.applyMessages([
    {
      version: "1.0",
      createSurface: {
        surfaceId: "form",
        catalogId: catalog.id,
        components: [{ id: "root", component: "Text", text: "Hello" }],
      },
    },
  ]);
  assert.equal(harness.engine.getSurface("form")?.rootId, "root");
  assert.deepEqual(harness.engine.getErrors(), []);
} finally {
  harness.engine.dispose();
}
```

This checks protocol acceptance and snapshots. Bound-value resolution, consumer
function execution, generated setters, presenter errors, and action dispatch
need mounted rendering. An empty error list after ingestion does not prove
these render-time behaviors work.

## Mounted Binding and Action Check

Mount `A2UISurface` with the harness engine in your existing React test setup.
This example uses the repository's `react-test-renderer` setup and a test-owned
presenter; that test tool is deprecated in React 19. You can use your app's
React Native Testing Library setup to exercise the same real input and button
handlers instead. Neither testing tool is shipped by this library.

```ts
import assert from "node:assert/strict";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { z } from "zod";
import {
  A2UIActionSchema,
  A2UIDynamicStringSchema,
  A2UISurface,
  defineA2UICatalog,
} from "a2ui-react-native-renderer";
import { createA2UITestHarness } from "a2ui-react-native-renderer/testing";

const catalog = defineA2UICatalog({
  id: "urn:test:form",
  components: {
    Form: {
      schema: z.object({
        value: A2UIDynamicStringSchema,
        action: A2UIActionSchema,
      }),
      presenter: ({ props, dispatch }) =>
        React.createElement("TestForm", {
          testID: "form",
          value: props.value,
          onChange: props.setValue,
          onPress: () => dispatch(props.action),
        }),
    },
  },
});
const harness = createA2UITestHarness({ catalogs: [catalog] });
let mounted: ReturnType<typeof TestRenderer.create> | undefined;

try {
  harness.engine.applyMessages([
    {
      version: "1.0",
      createSurface: {
        surfaceId: "form",
        catalogId: catalog.id,
        dataModel: { draft: "First" },
        components: [
          {
            id: "root",
            component: "Form",
            value: { "@path": "/draft" },
            action: {
              event: {
                name: "submit",
                context: { value: { "@path": "/draft" } },
              },
            },
          },
        ],
      },
    },
  ]);
  await act(() => {
    mounted = TestRenderer.create(
      React.createElement(A2UISurface, {
        engine: harness.engine,
        surfaceId: "form",
      }),
    );
  });
  await act(() =>
    mounted!.root.findByProps({ testID: "form" }).props.onChange("Edited"),
  );
  await act(() =>
    mounted!.root.findByProps({ testID: "form" }).props.onPress(),
  );
  assert.equal(harness.getActions()[0]?.action.context.value, "Edited");
  assert.deepEqual(harness.engine.getErrors(), []);
} finally {
  if (mounted) await act(() => mounted!.unmount());
  harness.engine.dispose();
}
```

In 1.0, `getActions()` returns action envelopes, so assertions read
`getActions()[0]?.action.context`. `getRendererMessages()` includes all outbound
envelopes: actions, function requests/results, and protocol-defined errors.
It is the harness's record of what would go through `onRendererMessage`.

Each call to either getter returns a fresh frozen array. Previously returned
arrays do not grow when later actions arrive. Payloads and timestamps retain
the engine's normal semantics; this helper does not normalize or clone them.
`getActions()` includes only successfully dispatched event actions. Function-call
actions are not user-action events; use `getRendererMessages()` to inspect
exchanged function messages.

Use `engine.getErrors()` for diagnostics and `engine.getSurface()` for data.
The 1.0 harness owns `onRendererMessage` and `onError`. Configure catalogs,
optional limits, and an optional function timeout; inspect recorded messages
and engine errors instead of supplying callbacks.
Dispose each engine in test cleanup; create another harness for another test.

The [Expo playground](./streaming-and-actions.md#runnable-expo-example) shares schema definitions
with its test catalog and demonstrates bundled replay and HTTP streaming.

## A2UI 0.9 And 0.9.1

Use rendering/catalog imports from `a2ui-react-native-renderer/v0_9` and
`createA2UITestHarness` from `a2ui-react-native-renderer/v0_9/testing`. Both
versions use the same harness; select `"v0.9"` or `"v0.9.1"` in each message.

Send `createSurface` with a `catalogId`, then separate `updateDataModel` and
`updateComponents` messages. Replace `{"@path": "/draft"}` with
`{ path: "/draft" }` in the mounted example. These versions' `getActions()`
returns action bodies, so the assertion becomes:

```ts
assert.equal(harness.getActions()[0]?.context.value, "Edited");
```

The 0.9 / 0.9.1 harness accepts catalogs and optional limits and records the
`onAction` callback. It has no `getRendererMessages()` or function-timeout option.
The same disposal, binding interaction, and recovery checks apply to all three
protocol versions. See the [migration guide](./migration.md).
