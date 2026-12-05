# Expo Consumer Example

An [Expo SDK 58](https://expo.dev/changelog/sdk-58) app that demonstrates the
A2UI renderer in a chat. **Restaurant Demo** replays bundled fixtures. **Gemini**
streams generated UI through the Expo server. The app owns its A2UI catalogs
and presenters.

## Run the chat demo

From the repository root:

```sh
pnpm install
pnpm build
pnpm --filter a2ui-renderer-example ios
# Or use an Android emulator:
pnpm --filter a2ui-renderer-example android
```

Run one simulator or emulator at a time. The first run builds the native app
with MapLibre and starts the Expo development server. On later launches, run
`pnpm --filter a2ui-renderer-example start` and press `i` or `a` to open the
installed app. Use **Playground options** to switch A2UI versions,
then tap **Find vegetarian dinner spots in Bandra** above the composer.
Restaurant Demo streams two fictional restaurants from the app bundle.
It requires no Gemini key or agent endpoint. The basemap loads from
[OpenFreeMap](https://openfreemap.org/) on iOS and Android.

Scroll the restaurant list below the map. Tap a restaurant card to center its
marker, or tap a marker to highlight its restaurant. Enter a dinner preference,
then tap **Choose** to get a scripted reply. In 1.0, try `Outdoor seating` and
wait for the availability check on Little Tamarind. The 1.0 flow also
demonstrates mixed catalogs, reactive checks,
and calls in both directions. Switching versions or selecting **Reset chat**
clears the transcript and cancels pending work.

The chat uses Expo UI on SwiftUI and Jetpack Compose and Streamdown for native
assistant Markdown. The shared chat controls use Liquid Glass where iOS
supports it and respect Reduce Transparency. The web build offers a selectable
list in the map area.

### Gemini

Set `GEMINI_API_KEY` in the Expo server environment or in
`example/expo/.env.local`, then restart the Expo development server. Open
**Playground options → Switch to Gemini**. Enter a prompt such as
“Make a packing checklist,” “Show a signup form with name and email fields,”
or “Compare two phones by price and battery life.”
Gemini streams Markdown and validated A2UI 1.0 operations through the Expo
Router endpoint using AG-UI. Text inputs and checkboxes update the surface
locally. A generated form's **Submit** sends the bound field values to Gemini
for a demo confirmation in the same chat. Use sample values for the demo.
Switching modes clears the chat and stops the active stream. If the server
cannot complete the reply, the transcript offers **Retry**.

The server limits each model reply to 64 KiB of cumulative UTF-8 chunk bytes
before passing it to the official A2UI SDK. Markdown and A2UI JSON share this
budget. A chunk that would exceed it is rejected, the provider is aborted, and
the chat offers Retry; UI already streamed remains visible. This is separate
from the renderer's component/data limits and Gemini's 4,000-token output cap.
The SDK still brings Zod 3 through `@a2ui/web_core`; the byte limit bounds its
input but does not remove the dependency advisory. Keep that finding open until
the SDK ships a compatible fix. This SDK is used by the example server and is
not a dependency of the published renderer.

Gemini mode uses 15 non-media A2UI 1.0 Basic components. Each exported component
has a description to help Gemini compose layouts from the available native
presenters. Ask for text only to get a plain chat reply.

### Restaurant Demo wire fixtures

- [A2UI 0.9](src/replay/fixtures/restaurant-0.9.a2ui.jsonl)
- [A2UI 0.9.1](src/replay/fixtures/restaurant-0.9.1.a2ui.jsonl)
- [A2UI 1.0](src/replay/fixtures/restaurant-1.0.a2ui.jsonl)

Each line is one raw A2UI operation. Restaurant Demo applies all but the last line
immediately, then streams the last data update after a delay. It assigns a
fresh surface ID per turn and generates interactive replies from the current
surface data.

The app registers its own component schemas and presenters. Restaurant Demo 0.9 and
0.9.1 use the public `/v0_9` entry with schemas for the legacy binding syntax.
Restaurant Demo 1.0 and Gemini use the public
`a2ui-react-native-renderer/v1` entry. The package root exposes the same 1.0 API.

## Renderer Showcase

Select **Renderer showcase** from **Playground options** for a separate
fixture screen. Its React Native presenters demonstrate a consumer-owned
catalog, progressive v0.9 surfaces, data binding, user actions, and recovery
after invalid updates.

Verification from the repository root:

```sh
pnpm example:typecheck
pnpm example:check
pnpm example:test
pnpm example:export
```

`example:test` runs the demo's route, streaming, catalog, and Replay suites with
deterministic data. It requires no Gemini key or running simulator.

`example:export` builds the package and then creates independent iOS and
Android production bundles. The example imports only the package name; it has
no Metro alias to package source.

The workspace dependency is intentional for this source example. Package
tarball installation is verified separately by the consumer smoke tests.

The chat's Streamdown dependency uses Worklets Bundle Mode. The workspace applies
`patches/metro@0.87.1.patch`, adapted from the
[Worklets setup recommendation](https://docs.swmansion.com/react-native-worklets/docs/bundleMode/setup/),
so Metro can transform worklet modules generated after its initial file scan.
Run installs from the repository root to apply the patch. The packed-consumer
checks copy this same policy and clear Metro's cache before each platform export.
The renderer package itself does not depend on Worklets or require this patch.
