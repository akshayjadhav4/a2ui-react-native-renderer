# Streaming And Actions

Examples use **A2UI 1.0** through the root import or `/v1`. For **A2UI 0.9
and 0.9.1**, use `/v0_9` and the [version-specific differences](#a2ui-09-and-091)
below. Keep the catalog and engine on the same protocol entry.

The renderer processes A2UI messages; it does not own the stream carrying them.
AG-UI, HTTP, WebSocket, SSE, local fixtures, and on-device inference can all feed
the same engine.

## Runnable Expo Example

The [Expo playground](../example/expo/README.md#run-the-chat-demo) shows two ways
to feed the renderer. Restaurant Demo replays bundled A2UI messages for 0.9,
0.9.1, and 1.0 without an API key. Gemini streams text and A2UI 1.0 operations
over AG-UI from an Expo Router endpoint. Generated form actions send their
bound values back through that endpoint. See the [example setup](../example/expo/README.md#gemini)
to enable Gemini.

## Message Lifecycle

For A2UI 1.0, the surface lifecycle uses:

1. `createSurface` to establish a surface, optionally with initial `components`,
   `dataModel`, and a default `catalogId`;
2. `updateDataModel` to change bound data;
3. `updateComponents` to add or replace graph components;
4. `deleteSurface` to remove the surface.

A component can select its own registered catalog with `@catalogId`; otherwise
it uses the surface default. `updateDataModel` requires `value`, with `null`
deleting the target.

Messages may arrive incrementally. Component definitions sent before `root` are
buffered. A surface renders as soon as its reserved `root` definition arrives;
present descendants render while missing child definitions stay pending. The
default pending output is `null`, or the app can pass `renderPending`.

## Simple Collection

Use `A2UIRenderer` when the application already holds one append-oriented
message array:

```tsx
<A2UIRenderer catalogs={[catalog]} messages={messages} />
```

If the new array retains the exact previous message objects as its prefix, only
the appended suffix is applied. Reusing the same array applies nothing. Replacing
or reordering earlier objects causes the current collection to be replayed, so
prefer immutable append semantics.

## React-Owned Engine With An App-Owned Stream

Create one engine in the mounted transcript owner. The hook keeps it stable and
disposes it after final unmount. Register your source in an effect so its
unsubscribe runs on cleanup. The source should deliver parsed A2UI message
objects; transport envelopes and transcript placement belong to the app.

```tsx
import { useEffect } from "react";
import { Text } from "react-native";
import {
  A2UISurface,
  useA2UIEngine,
  type A2UIRendererError,
  type A2UIRendererToAgentMessage,
} from "a2ui-react-native-renderer";

type DisplayItem =
  | { kind: "surface"; id: string; surfaceId: string }
  | { kind: "message"; id: string; text: string };

type MessageSource = {
  onA2UIMessage(handler: (message: unknown) => void): () => void;
};

type Props = {
  source: MessageSource;
  items: readonly DisplayItem[];
  onRendererMessage: (
    message: A2UIRendererToAgentMessage,
  ) => void | Promise<void>;
  onError: (error: A2UIRendererError) => void;
};

// catalog is your app-owned component catalog.
export function Transcript({
  source,
  items,
  onRendererMessage,
  onError,
}: Props) {
  const engine = useA2UIEngine({
    catalogs: [catalog],
    onRendererMessage,
    onError,
  });

  useEffect(
    () =>
      source.onA2UIMessage((message) => {
        engine.applyMessage(message);
      }),
    [source, engine],
  );

  return items.map((item) =>
    item.kind === "surface" ? (
      <A2UISurface
        key={item.id}
        engine={engine}
        surfaceId={item.surfaceId}
        renderPending={({ kind }) => <Text>Loading {kind}…</Text>}
        renderFallback={(error) => <Text>Unable to display: {error.code}</Text>}
      />
    ) : (
      <Text key={item.id}>{item.text}</Text>
    ),
  );
}
```

The transport-to-transcript bridge should record surface placement when it
observes `createSurface` and remove placement when it observes `deleteSurface`.
The engine owns surface content; the transcript owns where it appears.
The `Text` above is an app-owned React Native component.

Keep the catalog objects, their order, and effective resource limits unchanged
while mounted, including `functionTimeoutMs` if configured. New inline containers with equivalent values are accepted.
`onRendererMessage` and `onError` may change; future events use the latest callbacks.
Changing construction settings throws a configuration error. Remount the
transcript owner with a different key to create a fresh engine.

### Shared Context Or Longer Lifetime

For descendant components that call `useA2UISurface`, `useA2UIErrors`, or
`useA2UISurfaceIds`, mount `A2UIProvider` around them. Existing context hooks
continue to require a provider. An explicit surface engine takes precedence
over an outer provider and supplies its own context to app presenters.

Use `createA2UIEngine` when the engine's lifetime extends beyond a mounted React
feature; store it at that app-owned scope and dispose it when retired. A
provider or surface never disposes an external engine. An all-surface region
can simply render `<A2UIRenderer engine={engine} />`; omitted messages apply no
operations. Passing messages still uses the collection rules above.

## Progressive Components And Data

The producer may send children before their parent or send `root` before a
child. Each accepted `updateComponents` advances that surface's revision. A
created surface exposes `pendingComponentIds: ["root"]` until `root` arrives;
afterward the list contains distinct missing structural IDs reachable from
`root`. `useA2UISurface(surfaceId)` exposes this immutable snapshot. The
renderer uses the same pending state to call `renderPending` at a missing root
or at a child position requested through `renderChild`.

```tsx
<A2UISurface
  surfaceId="checkout"
  renderPending={({ componentId, kind }) => (
    <MySkeleton componentId={componentId} kind={kind} />
  )}
/>
```

The callback is optional and supplies no package-owned visuals. Missing bound
data resolves to `undefined` in a presenter; it is not listed among pending
component IDs. The app decides whether that value means loading or empty. The
protocol has no general completion signal, so an ID that never arrives stays
pending until the surface is updated or deleted. Timeout and retry behavior
belongs in the app transport.

## Batches And Recovery

`applyMessages` processes operations in order. Each valid message commits its
surface revision; an invalid message is reported and skipped. Later valid
messages still apply, including ones for the same surface. Subscribers receive
one final notification for the batch. A batch over the configured message
limit is rejected in full.

An unresolved nonempty child ID does not cause an error. Malformed components,
empty IDs, known cycles, excessive known depth, and resource-limit violations
still reject that one update atomically; a later valid update can recover the
surface. `onError` receives local diagnostics. In 1.0, `onRendererMessage`
also delivers protocol-defined errors and function messages; transport them
through the same connection as actions.

Do not render raw operation JSON as assistant text. Parse the transport payload,
pass only message objects to the engine, and expose failures through `onError`.

## Action Round Trip

When a presenter dispatches an event action, the engine resolves context from
the current surface data model and calls `onRendererMessage` with the complete
`{ version: "1.0", action }` envelope. The same callback delivers outbound
function requests, results, and protocol errors. Forward the envelope unchanged
through your app's transport:

```tsx
import { createA2UIEngine } from "a2ui-react-native-renderer";

const engine = createA2UIEngine({
  catalogs: [catalog],
  onRendererMessage: (message) => sendToAgent(message),
});

function sendToAgent(content: unknown): void | Promise<void> {
  // This example dedicates one engine to one receiving backend.
  const rendererDataModel = engine.getRendererDataModel(
    engine.getSnapshot().surfaceIds,
  );
  return agent.send({
    content,
    metadata: {
      a2uiRendererCapabilities: engine.getRendererCapabilities(),
      ...(rendererDataModel
        ? { a2uiRendererDataModel: rendererDataModel }
        : {}),
    },
  });
}

// Chat messages use the same sending function as actions.
void sendToAgent({ text: "Please confirm my order" });
```

`agent.send` and its outer payload are illustrative app-owned transport code.
Adapt them to your backend. `a2uiRendererCapabilities` and
`a2uiRendererDataModel` are separate transport metadata, not fields added to the
A2UI action envelope. The default capabilities list registered catalog IDs;
inline catalog documents require the agent's `acceptsInlineCatalogs` opt-in.
See the [API reference](./api.md#a2ui-10) for negotiation options. Apps can
also handle actions locally without sending them.

### Attach the Current Data Model

The agent opts in by setting `sendDataModel: true` in `createSurface`.
`getRendererDataModel(surfaceIds)` checks that flag automatically. The result
contains the **full current accepted model**, including local edits and
untouched fields, for each selected opted-in surface.

Call it when preparing outgoing messages to the creating agent, including
chat messages. Include all that destination's active surfaces in the selection.
For an engine shared across backends, supply only IDs owned by the receiving
backend; the helper cannot infer ownership. There is no default global selection.

The helper excludes missing, deleted and opted-out surfaces, deduplicates IDs,
and returns `undefined` if nothing qualifies. Otherwise it returns a detached,
deeply frozen `{ version: "1.0", surfaces }` value to place under
`a2uiRendererDataModel`. It sends no network messages and does not change engine
state or invoke callbacks. Snapshots expose readonly creation `version` and
`sendDataModel` fields; updates retain them.

Included models must be JSON objects. An array or scalar root causes a
synchronous `TypeError` without a partial result or `onError` call. Nested JSON
arrays are valid; deleted array slots are serialized as `null`. Handle preparation
failures at your app's sending boundary instead of silently sending without
requested data. Rendering non-object data models remains supported.

Do not add a visible fake user message unless that is an intentional product
choice. Action-only turns can remain protocol events while the server responds
with text, data updates, component updates, or surface deletion.

## Lifetime

`useA2UIEngine` handles final engine cleanup, including Strict Mode effect
replay. Clean up your own source subscriptions in their effects. One surface
unmounting does not retire an engine owned by a still-mounted ancestor.

Call `engine.dispose()` when an application-owned engine will never be used
again. Disposal releases protocol state and package subscriptions.
Do not dispose an engine merely because one surface was deleted.

## A2UI 0.9 And 0.9.1

Use `a2ui-react-native-renderer/v0_9` for catalog and rendering imports. Keep the
same engine ownership, subscription cleanup, progressive rendering, and batch
recovery patterns. These versions require a surface `catalogId` and separate
`updateComponents` / `updateDataModel` messages for initial content. Use
`version: "v0.9"` or `"v0.9.1"` and `{ path: "/name" }` bindings.

Replace `onRendererMessage` with `onAction`. It receives the action body rather
than a 1.0 envelope, so the app adds the surface's wire version when forwarding:

```tsx
import { createA2UIEngine } from "a2ui-react-native-renderer/v0_9";

const engine = createA2UIEngine({
  catalogs: [catalog],
  onAction(action) {
    const surface = engine.getSurface(action.surfaceId);
    if (surface) return agent.send({ version: surface.version, action });
  },
});
```

For opted-in data, use `getClientDataModel(surfaceIds)` and the transport
metadata key `a2uiClientDataModel`. The helper requires included models to be
JSON objects with the same creation version; mixing 0.9 and 0.9.1 in one result
throws. Unlike 1.0 renderer metadata, it rejects non-JSON array slots. Report
local errors through `onError`; the 1.0 function exchange and capability helpers
are not part of these entries. See the [migration guide](./migration.md).
