# Errors And Security

A2UI is remotely produced declarative presentation data. Treat every message,
component property, binding, URL, and action context as untrusted input.

## Validation Boundary

Use Zod 4.6.6 or newer (below 5) when defining catalogs for any supported
protocol. The engine rejects Zod 3 catalog, function-argument, and theme schemas
at construction. Patched Zod rejects oversized constrained collections before
parsing their elements. The raw component-array length is checked against
`maxComponentsPerSurface` before wire validation; rejected updates leave accepted
state unchanged. Transport response-size limits remain the host's responsibility.
Declare upper bounds on app-owned collection schemas, including function
arguments. Zod can short-circuit a declared maximum; it cannot infer a safe size
for an unconstrained array from the component count limit.

Before publishing a surface update, the engine checks:

- the selected protocol's message shape and operation (1.0 by default, or
  v0.9/v0.9.1 through the legacy entry);
- registered and unique catalog IDs;
- component names and Zod property schemas;
- duplicate or empty IDs and structural child markers;
- known graph cycles and depth, including definitions buffered before `root`;
- binding and structural JSON pointers;
- configured message, graph, and data-model limits.

Validation is necessary but does not make a presenter safe. Consumers must also
restrict native capabilities exposed by their own components and functions.

Dynamic bound values and function results are resolved and checked during
mounted rendering; presenter failures are also render-time errors. An empty
error list after headless ingestion does not prove those paths are valid.
See [Testing](./testing.md) for checks that mount a surface.

## Error Codes

| Code                      | Meaning                                                                                  |
| ------------------------- | ---------------------------------------------------------------------------------------- |
| `INVALID_MESSAGE`         | Message does not satisfy a supported operation contract                                  |
| `UNSUPPORTED_VERSION`     | Message declares a version unsupported by the selected engine API                        |
| `UNKNOWN_CATALOG`         | Surface requests a catalog not registered in its engine                                  |
| `DUPLICATE_CATALOG`       | Retained public code; duplicate engine catalog IDs throw `TypeError` during construction |
| `UNKNOWN_COMPONENT`       | Graph requests a component absent from the surface catalog                               |
| `INVALID_COMPONENT_PROPS` | Component properties fail the consumer Zod schema                                        |
| `INVALID_ROOT`            | Retained for compatibility; an absent root is now pending                                |
| `INVALID_REFERENCE`       | Empty ID, duplicate ID, known cycle, or arbitrary child call                             |
| `BINDING_ERROR`           | Data pointer, typed bound value, or local setter is invalid                              |
| `FUNCTION_ERROR`          | Function lookup, arguments, execution, or return value failed                            |
| `PRESENTER_ERROR`         | Consumer presenter or fallback failed during React rendering                             |
| `RESOURCE_LIMIT_EXCEEDED` | Configured batch, graph, depth, or data limit was exceeded                               |

Errors include safe routing identifiers where available. `cause` may contain
sensitive runtime detail and should be restricted to trusted telemetry.

A missing `root` or valid structural child definition is pending, so it does
not call `onError` or produce `INVALID_REFERENCE`. An absent data path reaches
the presenter as `undefined`. The protocol has no general completion signal;
the app decides whether to show loading UI or apply a transport timeout.

If the app's agent transport supports validation feedback, it can translate a
structured renderer error into its own `VALIDATION_FAILED` feedback envelope
using `surfaceId`, `path`, and `message`. Do this in the app's `onError` handler;
the renderer never sends network feedback. Do not forward the raw `cause`,
message payload, or data model without an explicit privacy decision.

In 1.0, `onRendererMessage` also receives protocol-defined error envelopes such
as `UNALLOWED_PARENT`, `UNALLOWED_CHILD`, and `EXPRESSION_ERROR`. These wire errors
are separate from the local diagnostic codes above. The engine derives placement
errors from the catalog's `allowedParents` and `allowedChildren` rules; the app
provides the rules and transport. Functions additionally enforce `allowedCallers`
and user-activation requirements. A host must still authorize sensitive effects;
protocol validation does not replace application authorization.

## Diagnostics Modes

- `auto` follows React Native's `__DEV__` global.
- `development` logs a sanitized code-and-identifiers diagnostic when no custom
  fallback exists.
- `production` displays and logs no default diagnostic.

`renderFallback` may provide an application-native error state in any mode. If
the fallback itself throws, the renderer returns `null`. `onError` remains the
authoritative channel for telemetry and recovery.

## Resource Limits

Defaults are conservative correctness boundaries, not universal performance
targets. `maxComponentsPerSurface` also caps the number of distinct unresolved
child IDs in a candidate graph:

```tsx
const engine = createA2UIEngine({
  catalogs: [catalog],
  limits: {
    maxComponentsPerSurface: 250,
    maxComponentDepth: 40,
    maxDataModelBytes: 256 * 1024,
    maxMessagesPerBatch: 250,
  },
});
```

Choose lower limits for expensive presenters or constrained devices. Apply
transport-level response-size and timeout limits as well; those concerns are
outside this package.

## Consumer Security Checklist

- Register only components and functions the agent is allowed to invoke.
- Validate URLs and permit only required schemes before calling `Linking`.
- Require user confirmation for purchases, destructive actions, permissions,
  external navigation, and sensitive data submission.
- Keep secrets, credentials, and authorization decisions out of A2UI data
  models.
- Treat event names and context as requests, not authorization.
- Enforce authorization again on the server receiving an action.
- Avoid render-time network requests and non-deterministic function effects.
- Send structured telemetry without raw messages or complete data models unless
  an explicit privacy policy permits it.
- Pin and review catalog IDs used by the model or server.

## Reporting Vulnerabilities

Do not open a public issue containing exploit details or sensitive data. Follow
the private reporting instructions in [SECURITY.md](../SECURITY.md).
