# React Native A2UI Renderer

Render agent-generated [A2UI](https://a2ui.org/) interfaces in **React Native and
Expo** using your own components and design system.

Your backend sends JSON describing components and data. The renderer validates
it against your **catalog**—an allowlist of Zod schemas and React presenters—and
updates the native UI as messages arrive.

**A2UI messages → your catalog → your native components**

Your app supplies the components, styling, transport and agent integration.
No Basic Catalog or other visual catalog is bundled.

## Supported versions

| A2UI protocol | Package import                                                  | Message `version` |
| ------------- | --------------------------------------------------------------- | ----------------- |
| 1.0 (default) | `a2ui-react-native-renderer` or `a2ui-react-native-renderer/v1` | `"1.0"`           |
| 0.9           | `a2ui-react-native-renderer/v0_9`                               | `"v0.9"`          |
| 0.9.1         | `a2ui-react-native-renderer/v0_9`                               | `"v0.9.1"`        |

Import catalog helpers and rendering APIs from the same entry. Choose the entry
that matches your agent's messages; the renderer does not switch protocols
automatically. The `/v0_9` entry handles both 0.9 and 0.9.1.

Upgrading from npm 1.x? npm 2.0 changes the default API to A2UI 1.0 and requires
Zod 4 for every protocol. See the [migration guide](./docs/migration.md).

## Install

```sh
npm install a2ui-react-native-renderer 'zod@^4.6.6'
```

Requires React ≥18.2, React Native ≥0.76 and Zod ≥4.6.6 <5, with Node.js ≥20
for tooling. Ships ESM and TypeScript declarations. Use the React and React
Native versions supplied by your app.

## Quick start

Define a catalog outside your React component. Each entry pairs a schema for
incoming properties with a presenter that renders them:

```tsx
import { Text } from "react-native";
import { z } from "zod";
import {
  A2UIRenderer,
  defineA2UICatalog,
  type A2UIMessage,
} from "a2ui-react-native-renderer";

const catalog = defineA2UICatalog({
  id: "example.com:app",
  components: {
    Text: {
      schema: z.object({ text: z.string() }),
      presenter: ({ props }) => <Text>{props.text}</Text>,
    },
  },
});

const messages: A2UIMessage[] = [
  {
    version: "1.0",
    createSurface: {
      surfaceId: "welcome",
      catalogId: catalog.id,
      components: [{ id: "root", component: "Text", text: "Hello from A2UI" }],
    },
  },
];

export function AgentUI() {
  return <A2UIRenderer catalogs={[catalog]} messages={messages} />;
}
```

This displays **Hello from A2UI**. A **surface** is an independently updated
interface. Its entry component has the ID `root`. The incoming `component` name
must match a catalog entry; a supplied `catalogId` must match a registered catalog.
In 1.0, components can select their own catalog with `@catalogId`.

`A2UIRenderer` owns the engine and displays all active surfaces. Append incoming
messages to a new array while preserving earlier message objects. Keep catalog
objects stable while mounted. Later messages can update components or data and
delete surfaces. See [core concepts](./docs/concepts.md) for the lifecycle.

### Using 0.9 or 0.9.1

For A2UI 0.9 or 0.9.1, replace the quick-start imports with:

```tsx
import {
  A2UIRenderer,
  defineA2UICatalog,
  type A2UIMessage,
} from "a2ui-react-native-renderer/v0_9";
```

Define the same text catalog using these imports. In 0.9 and 0.9.1, messages create the
surface and supply its components separately. Replace the quick-start messages
with this array; use `"v0.9"` for a 0.9 agent:

```json
[
  {
    "version": "v0.9.1",
    "createSurface": { "surfaceId": "welcome", "catalogId": "example.com:app" }
  },
  {
    "version": "v0.9.1",
    "updateComponents": {
      "surfaceId": "welcome",
      "components": [
        { "id": "root", "component": "Text", "text": "Hello from A2UI" }
      ]
    }
  }
]
```

Bindings in 0.9 and 0.9.1 use `{path: "/name"}` and action callbacks use `onAction`.
A2UI 1.0 uses `{"@path": "/name"}` and `onRendererMessage`. See the
[migration guide](./docs/migration.md) for the complete differences.

## Connect your backend

For streamed messages or individual surface placement, use `useA2UIEngine`
with `A2UISurface`. This example reuses the 1.0 `catalog` above:

```tsx
import { useEffect } from "react";
import {
  A2UISurface,
  useA2UIEngine,
  type A2UIRendererToAgentMessage,
} from "a2ui-react-native-renderer";

export function AgentSurface({
  subscribe,
  send,
  surfaceId,
}: {
  subscribe: (receive: (message: unknown) => void) => () => void;
  send: (message: A2UIRendererToAgentMessage) => void | Promise<void>;
  surfaceId: string;
}) {
  const engine = useA2UIEngine({
    catalogs: [catalog],
    onRendererMessage: send,
    onError: (error) => console.error("A2UI rendering failed", error),
  });

  useEffect(
    () => subscribe((message) => engine.applyMessage(message)),
    [engine, subscribe],
  );

  return <A2UISurface engine={engine} surfaceId={surfaceId} />;
}
```

`subscribe` and `send` are functions supplied by your app. `subscribe` delivers
decoded A2UI message objects and returns an unsubscribe function; `send` handles
outgoing action, function and error messages. Use AG-UI, HTTP streaming, SSE,
WebSocket or another transport. Your app owns message decoding and connections.
The hook disposes its engine on unmount; React runs the subscription cleanup.

For multiple surfaces in one session, create one engine in their shared owner
and pass it to each `A2UISurface`. Use `createA2UIEngine` outside React and call
`dispose()` when finished. See [streaming and actions](./docs/streaming-and-actions.md).

## Bindings, interactions and recovery

- **Editable values:** define a property with an `A2UIDynamic*Schema` helper.
  A 1.0 value such as `{"@path": "/name"}` resolves against the surface data.
  A bound `value` property gives the presenter `props.value` and optional
  `props.setValue`. Call the setter from your native input handler.
- **Actions:** define an `A2UIActionSchema` property and call
  `dispatch(props.action)` from a native interaction. Your app handles the
  resulting message in `onRendererMessage` (`onAction` for 0.9 and 0.9.1).
- **Layouts and lists:** use child-reference schemas and `renderChild` to place
  registered children, including data-driven templates.
- **Partial delivery:** all three versions support progressive component updates.
  Use `renderPending` for missing components. Missing bound data resolves to
  `undefined`; your app supplies loading, timeout and retry behavior.
- **Errors:** use `onError` for reporting and `renderFallback` for error UI.
  Invalid messages preserve accepted state where possible; later valid updates
  can recover. Configure engine `limits` for your app's resource budget.

See [catalogs](./docs/catalogs.md) for presenter patterns and
[errors and security](./docs/errors-and-security.md) for validation boundaries.

## Give your agent the catalog

Export JSON Schema so your backend can tell the agent which components,
properties and functions the app accepts:

```ts
import { exportA2UIV1CatalogSchema } from "a2ui-react-native-renderer/catalog-schema";

const agentCatalog = exportA2UIV1CatalogSchema(catalog);
```

Use `exportA2UICatalogSchema` from the same entry for 0.9 and 0.9.1 catalogs. Generate
the JSON in a build environment that can load your catalog, then deliver it
through your agent infrastructure. For server-side generation, keep schemas
separate from native imports. Presenters and function implementations are excluded.
See [catalog export](./docs/catalogs.md#export-a-catalog-for-an-agent).

## Build troubleshooting

Expo's Babel preset handles Zod's syntax. If a bare React Native build reports
an `Export namespace` error, follow the
[Babel compatibility fix](./docs/migration.md#bare-react-native-babel-setup).

## Example and guides

The [Expo playground](./example/expo/README.md) includes replay fixtures for all
three protocols and optional Gemini-generated 1.0 UI streamed through AG-UI.

- [API reference](./docs/api.md) — exports, options and types
- [Catalogs](./docs/catalogs.md) — components, bindings, children and functions
- [Streaming and actions](./docs/streaming-and-actions.md) — engine ownership and transport
- [Testing](./docs/testing.md) — test your catalog with the real engine
- [Migration](./docs/migration.md) — protocol and package upgrades
- [Changelog](./CHANGELOG.md) · [Contributing](./CONTRIBUTING.md)

## License

Apache-2.0
