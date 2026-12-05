# Catalogs

Examples use **A2UI 1.0** through the root import or `/v1`. For **A2UI 0.9
and 0.9.1**, use `/v0_9` and the [version-specific differences](#a2ui-09-and-091)
below. Import component helpers and rendering APIs from the same entry.

A catalog is the consuming application's explicit allowlist of native A2UI
capabilities. The package provides catalog contracts but no component catalog.

## Define Components

Each component combines a Zod object schema with a presenter. The examples below
reuse these imports:

```tsx
import { Pressable, Text, TextInput, View } from "react-native";
import { z } from "zod";
import {
  A2UIActionSchema,
  A2UIChildListSchema,
  A2UIComponentIdSchema,
  A2UIDynamicStringSchema,
  defineA2UICatalog,
  defineA2UIComponent,
  defineA2UIFunction,
} from "a2ui-react-native-renderer";

const Label = defineA2UIComponent({
  schema: z.object({
    text: A2UIDynamicStringSchema,
    tone: z.enum(["normal", "muted"]).optional(),
  }),
  presenter: ({ props }) => (
    <Text style={{ opacity: props.tone === "muted" ? 0.6 : 1 }}>
      {props.text}
    </Text>
  ),
  description: "Native text label",
});

const catalog = defineA2UICatalog({
  id: "example.com:catalog:1",
  components: { Label },
});
```

The component name is the map key (`Label`). It must match the `component`
field in `createSurface.components` or `updateComponents`. Set the surface's
`catalogId` to `catalog.id`, or select a registered catalog per component with
`@catalogId`.

The message's `version` is the A2UI wire version (`"1.0"`). A suffix such as
`:1` in the catalog ID versions the app's own component contract; it is
independent of the wire version. Styling comes from your presenters and app
providers.

Descriptions are optional runtime metadata. If provided, they cannot be empty.

## Export A Catalog For An Agent

Use the same catalog definition for mobile rendering and agent guidance:

```ts
import { exportA2UIV1CatalogSchema } from "a2ui-react-native-renderer/catalog-schema";

const document = exportA2UIV1CatalogSchema(catalog);
const json = JSON.stringify(document);
// The application stores or sends json to its agent through its own infrastructure.
```

The document is an A2UI 1.0 JSON Schema catalog with `protocolVersion: "1.0"`
and `catalogId` equal to `catalog.id`. Component names and descriptions,
supported Zod properties, placement rules, and function declarations come from
the catalog. The document contains no presenter or `execute` callback.
The `catalog-schema` import is separate from
the React Native package root; use it during a build or on a server that can
load the app's catalog module. If that module imports native components,
generate a JSON artifact in a compatible build environment and let the server
deliver the artifact. The app owns that delivery.

Sharing this document keeps agent guidance derived from the client's schema,
but does not automatically enforce validation on the server or negotiate a
catalog with the client. The app configures its agent/validator and supplies
any referenced official common-type schemas needed by its JSON Schema tool.
The client's engine still validates received messages against its registered
catalog. Keep catalog IDs aligned and version incompatible contract changes.

The exporter supports strings, numbers, booleans, literals, enums, nested
objects, arrays, unions, optional and nullable fields, JSON defaults,
representable bounds, and descriptions. `A2UIComponentIdSchema`,
`A2UIChildListSchema`, `A2UIActionSchema`, `A2UIDataBindingSchema`, and the
`A2UIDynamic*Schema` helpers export official A2UI common-type references.
An ordinary `z.string()` remains a literal string. Unsupported transforms,
refinements, coercion, unsupported formats, recursive schemas, and defaults
that cannot be encoded as JSON throw a `TypeError` such as
`Unsupported catalog schema at components.Card.title`. Fix that field or use
another representable schema before delivering the document to an agent.

Function entries include the declared `returnType`, `allowedCallers`, and any
`requiresUserActivation` rule. Calls use `@call` and `args`; the declaration
controls result validation, and a call cannot override it with `returnType`.
Use representable argument schemas that describe the values your agent may
send. Unsupported conversion reports a path such as
`functions.formatCount.args.count`.

## Presenter Contract

A presenter receives:

- `props`: schema-validated, dynamically resolved values;
- `surfaceId` and `componentId`: stable protocol identifiers;
- `scope`: current template value and absolute pointer path;
- `renderChild(componentId, scopePath?)`: renders an explicit child reference;
- `dispatch(action)`: emits an event or invokes a declared function;
- `validation` and `accessibility`: resolved 1.0 metadata for your native control.

Presenters are ordinary React components. They may use React Native, Expo UI, a
design system, or application-specific native modules. Keep them deterministic
during render and perform effects through native callbacks.

### Accessibility in A2UI 1.0 presenters

Use the resolved `accessibility` argument to apply `@accessibility` to the
native control. Use the visible label or title as the fallback. For a button
with a text child, React Native can infer the label from its rendered text
children when the presenter leaves `accessibilityLabel` undefined.

```tsx
presenter: ({ props, accessibility, dispatch }) => (
  <Pressable
    accessibilityRole="button"
    accessibilityLabel={accessibility?.label ?? props.title}
    accessibilityHint={accessibility?.description}
    accessibilityLiveRegion={
      accessibility?.live === "off" ? "none" : accessibility?.live
    }
    aria-hidden={accessibility?.hidden}
    onPress={() => dispatch(props.action)}
  >
    <Text>{props.title}</Text>
  </Pressable>
);
```

Apply `aria-hidden` to the native container when hiding an entire subtree from
assistive technologies. Android uses `accessibilityLiveRegion` for announcements.
On iOS, a presenter can announce changes to visible content in an effect using
`AccessibilityInfo.announceForAccessibilityWithOptions`, with `queue: true`
for polite updates. Skip announcements while the element or its container is hidden.
[React Native accessibility props](https://reactnative.dev/docs/accessibility)
· [AccessibilityInfo](https://reactnative.dev/docs/accessibilityinfo#announceforaccessibilitywithoptions)

Accessibility expressions can call a declared agent function without a local
implementation. While its reply is pending, presenters can use their visible
text fallback; other resolved attributes remain available. The renderer updates
the metadata when the current request completes and ignores retired replies.

### Reactive Updates

- The renderer automatically preserves healthy presenters when their component,
  resolved props, identifiers, full scope value, and services are unchanged.
  Template siblings with unchanged item scopes can remain mounted without
  another protocol-driven presenter call. A root scope `/` exposes the whole
  model, so any changed root data remains observable even when one bound prop
  is unchanged.
- Generated setters and `renderChild` stay stable while their ownership and
  capabilities are unchanged. Children subscribe to current surface state, so
  child updates and progressive arrival work when the parent is preserved.
  Component replacement/rebind still invalidates old setters; app context and
  local presenter state still update through normal React behavior.

## Dynamic Values And Bindings

Use `A2UIDynamicStringSchema`, `A2UIDynamicNumberSchema`,
`A2UIDynamicBooleanSchema`, `A2UIDynamicStringListSchema`, or
`A2UIDynamicValueSchema` when a property may be a literal, binding, or function
call.

```tsx
const Input = defineA2UIComponent({
  schema: z.object({ value: A2UIDynamicStringSchema }),
  presenter: ({ props }) => (
    <TextInput
      value={props.value ?? ""}
      editable={props.setValue !== undefined}
      onChangeText={props.setValue}
    />
  ),
});
```

If the 1.0 wire value is `{"@path": "/form/name"}`, the presenter receives the
resolved string or `undefined` when the path is missing, plus a generated
`setValue` setter. Literal and function values have no setter. Its public type
is optional: call `props.setValue?.(next)` or use its presence to control native
editability. The setter updates only that surface's data model; it does not send
a network message. JSON Pointer escaping follows RFC 6901 (`~0` for `~`, `~1`
for `/`).

Addresses preserve empty field names: `/record/` reads the field named `""`
inside `record`, while `/record` reads the whole object. Repeated separators
also preserve empty fields. A2UI uses `/` for the whole model; an empty path
passed to a data update is also a root alias. A relative empty path or `.`
binding refers to its current scope.

Array addresses must use canonical item numbers such as `/items/0`.
`/items/length`, `/items/01` and `/items/-` are invalid and report structured
errors. Valid missing fields or list items still resolve to `undefined`.
Object fields named `length` or `01` remain valid; reads only use own fields.

Typed dynamic fields reject wrong-type bound reads, function results, and local
writes through `onError`. A saved setter cannot write after its component is
replaced or its surface is deleted. Nested object and array fields follow the
same resolved-value and optional-setter rules. A component schema cannot define
a real property with the same name as a generated setter for a sibling dynamic
field.

Relative paths resolve against the current template scope. This allows one
template component to read and write each repeated item without losing its
absolute pointer context.

In 1.0, `A2UIDynamicBooleanSchema` coerces resolved values using the protocol
rules: validation results use `valid`, case-insensitive `"true"` becomes `true`,
and nonzero numbers become `true`. Missing bound values, `null`, other strings,
and other objects or arrays become `false`. The same rules apply to dynamic
boolean function arguments and accessibility `hidden`. Setter writes still
require booleans. Protocols 0.9 and 0.9.1 retain their strict bound-value checks.

## Children And Templates

Use `A2UIComponentIdSchema` for one structural child. The presenter receives a
string ID:

```tsx
const Card = defineA2UIComponent({
  schema: z.object({ child: A2UIComponentIdSchema }),
  presenter: ({ props, renderChild }) => (
    <View>{renderChild(props.child)}</View>
  ),
});
```

Use `A2UIChildListSchema` for a child list. Resolved children contain an ID and
base path:

```tsx
const Column = defineA2UIComponent({
  schema: z.object({ children: A2UIChildListSchema }),
  presenter: ({ props, renderChild }) => (
    <View>
      {props.children.map((child) => renderChild(child.id, child.basePath))}
    </View>
  ),
});
```

The wire form may be a static component-ID list such as `["title", "input"]`,
or a template such as `{ "componentId": "row", "path": "/items" }` that repeats
one component against a data-model path. The template's `path` is a structural
field; keep it as `path` in all three versions. Within a 1.0 row, a relative
binding such as `{"@path": "name"}` reads that item's `name`, and
`{"@call": "@index"}` gives its zero-based position. An `args.offset` of `1`
can produce human-facing row numbers. A plain `z.string()` remains a
literal property and is never treated as a child reference. Missing marked
children remain pending so a later update can fill them; known cycles, empty
IDs, excessive depth, and resource limits are rejected before commit.

## Actions

Use `A2UIActionSchema` in interactive component schemas. Call `dispatch` only
from an interaction handler:

```tsx
const Button = defineA2UIComponent({
  schema: z.object({
    label: A2UIDynamicStringSchema,
    action: A2UIActionSchema,
  }),
  presenter: ({ props, dispatch }) => (
    <Pressable onPress={() => dispatch(props.action)}>
      <Text>{props.label}</Text>
    </Pressable>
  ),
});
```

For example, a 1.0 button's wire action can be:

```json
{
  "event": {
    "name": "save",
    "context": { "name": { "@path": "/form/name" } }
  }
}
```

Event context bindings resolve at dispatch time, so the consumer receives the
latest form or template data in a `version: "1.0"` action envelope through
`onRendererMessage`. Your app sends it to the agent. A function-call action uses
`{ "functionCall": { "@call": "functionName", "args": {} } }` instead.
See the [1.0 API](./api.md#a2ui-10) for the function exchange and the
[streaming guide](./streaming-and-actions.md) for engine ownership and transport.

## Functions

Functions are catalog-owned and schema validated:

```tsx
const formatCount = defineA2UIFunction({
  name: "formatCount",
  args: z.object({ count: z.number() }),
  returnType: "string",
  execute: ({ count }) => `${count} items`,
});

const catalog = defineA2UICatalog({
  id: "example.com:catalog:1",
  components: { Label },
  functions: [formatCount],
});
```

A 1.0 dynamic property can call it with
`{"@call": "formatCount", "args": {"count": 3}}`. Allowed return kinds are
`string`, `number`, `boolean`, `object`, `array`, `validationResult`, `any`, and
`void`. Arguments and results are validated.

Functions default to `allowedCallers: "rendererOnly"`. Use `"agentOnly"` or
`"rendererOrAgent"` only when the agent should be allowed to invoke the local
implementation. `requiresUserActivation: true` restricts a renderer-only
function to user interactions. A declaration without `execute` lets the renderer request function results
from an agent through the function exchange; your app transports those requests
and responses.

Local functions used while rendering must be synchronous, deterministic and
side-effect free because data changes can evaluate them again. Local
function-call actions also require synchronous implementations. An agent's
`callRendererFunction` request can invoke an asynchronous local implementation.
See the [1.0 API](./api.md#a2ui-10) for caller policies and function lifetime.

## A2UI 0.9 And 0.9.1

Import the same helper names from `a2ui-react-native-renderer/v0_9` and define
the catalog with those helpers. The component, input, child-rendering, and event
presenter patterns above apply to both versions. These wire and API differences
matter:

| Feature             | A2UI 1.0                                         | A2UI 0.9 / 0.9.1                                  |
| ------------------- | ------------------------------------------------ | ------------------------------------------------- |
| Message version     | `"1.0"`                                          | `"v0.9"` / `"v0.9.1"`                             |
| Initial components  | Can be inline in `createSurface`                 | Send `updateComponents` after creation            |
| Catalog selection   | Surface default or component `@catalogId`        | Required surface `catalogId`                      |
| Binding             | `{"@path": "/name"}`                             | `{ "path": "/name" }`                             |
| Function call       | `{"@call": "formatCount", "args": {"count": 3}}` | `{ "call": "formatCount", "args": {"count": 3} }` |
| Function definition | `returnType: "string"`                           | `returns: "string"`                               |
| Event callback      | `onRendererMessage`                              | `onAction`                                        |
| Catalog export      | `exportA2UIV1CatalogSchema`                      | `exportA2UICatalogSchema`                         |
| Surface theme       | App providers and presenter styling              | Optional `themeSchema` and presenter `theme`      |

For 0.9 and 0.9.1, `defineA2UIFunction` requires a local `execute` implementation
and supports return kinds `string`, `number`, `boolean`, `object`, `array`, and
`unknown`. Function-call actions execute locally. A call's optional `returnType`
is advisory; the function declaration controls validation. Caller policies,
`@index`, `@checks`, and `@accessibility` belong to the 1.0 API.

Export 0.9 and 0.9.1 catalogs with:

```ts
import { exportA2UICatalogSchema } from "a2ui-react-native-renderer/catalog-schema";

const document = exportA2UICatalogSchema(catalog);
```

This document's `$id` and `catalogId` equal `catalog.id`. It describes both
0.9 wire versions and excludes presenters and function implementations, just as
the 1.0 exporter does. Keep the catalog definition and exporter paired with the
same protocol. See the [README](../README.md#using-09-or-091) for complete initial
messages and the [migration guide](./migration.md) for upgrade details.

### Surface Themes In 0.9 And 0.9.1

Optionally describe your app's theme in the catalog. Inline presenters infer
its fields and receive the validated theme separately from component props:

```tsx
import { defineA2UICatalog } from "a2ui-react-native-renderer/v0_9";

const themeSchema = z.object({
  primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  spacing: z.number().min(0).default(12),
});

const catalog = defineA2UICatalog({
  id: "urn:example:a2ui:themed:v1",
  themeSchema,
  components: {
    Label: {
      schema: z.object({ text: z.string() }),
      presenter: ({ props, theme }) => (
        <Text style={{ color: theme?.primaryColor ?? "#222222" }}>
          {props.text}
        </Text>
      ),
    },
  },
});
```

The server supplies theme values when creating a surface:

```json
{
  "version": "v0.9.1",
  "createSurface": {
    "surfaceId": "main",
    "catalogId": "urn:example:a2ui:themed:v1",
    "theme": { "primaryColor": "#3366FF" }
  }
}
```

The example's accepted theme includes `spacing: 12` because the supplied object
is parsed through the schema. If the entire theme is omitted, it remains
`undefined`: the schema is not run. Your presenters choose their fallback styles.
The same behavior applies to `v0.9`.

Themes contain static JSON values and are detached and deeply frozen on
acceptance. Data/component updates preserve the theme; delete/recreate starts
with the new theme or `undefined`. Bindings and functions inside theme fields
are not evaluated. Styling, native controls and device-theme detection remain
app responsibilities.

Reusable components can explicitly declare their theme type:

```tsx
import { defineA2UIComponent } from "a2ui-react-native-renderer/v0_9";

const labelSchema = z.object({ text: z.string() });
const Label = defineA2UIComponent<
  typeof labelSchema,
  z.output<typeof themeSchema>
>({
  schema: labelSchema,
  presenter: ({ props, theme }) => (
    <Text style={{ color: theme?.primaryColor ?? "#222222" }}>
      {props.text}
    </Text>
  ),
});
```

Register it in a catalog with a compatible `themeSchema`. Existing components
without explicit theme typing remain usable. Without a custom schema, a supplied
theme object is accepted as a generic readonly record with unknown field values.
`engine.getSurface(id)?.theme` also exposes a generic readonly record because an
engine can hold surfaces from different catalogs. Narrow fields before using
them, or validate against your known catalog schema for typed host access.

`exportA2UICatalogSchema(catalog)` includes the theme rules at `$defs.theme`.
Existing exporter restrictions apply: unsupported transforms/refinements fail
with the theme field path. Runtime parsing follows Zod defaults and unknown-key
rules. Invalid supplied themes reject creation through `onError` with
`INVALID_MESSAGE` and a path under `/createSurface/theme`; later valid messages
can recover. Scalar, array and null themes are rejected even without a schema.
The renderer does not automatically send descriptions or schemas to a model.

## Catalog Versioning

Treat a catalog ID as a contract version. If a component name or property
changes incompatibly, publish a new catalog ID and keep old surfaces paired with
their original catalog. Do not silently reinterpret an existing catalog ID.
