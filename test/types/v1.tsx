import { Text, TextInput } from "react-native";
import { z } from "zod";
import {
  A2UIActionSchema,
  A2UIChildListSchema,
  A2UIDataBindingSchema,
  A2UIDynamicBooleanSchema,
  A2UIDynamicStringSchema,
  A2UIProvider,
  A2UIRenderer,
  A2UISurface,
  createA2UIEngine,
  defineA2UICatalog,
  defineA2UIFunction,
  useA2UIEngine,
  useA2UISurface,
  type A2UIEngine,
  type A2UIMessage,
  type A2UIRendererToAgentMessage,
} from "a2ui-react-native-renderer";
import {
  createA2UIEngine as createPinnedEngine,
  type A2UIEngine as PinnedEngine,
} from "a2ui-react-native-renderer/v1";
import { createA2UIEngine as createLegacyEngine } from "a2ui-react-native-renderer/v0_9";
import { createA2UITestHarness } from "a2ui-react-native-renderer/testing";
import { exportA2UIV1CatalogSchema } from "a2ui-react-native-renderer/catalog-schema";

const catalog = defineA2UICatalog({
  id: "urn:consumer:public",
  instructions: "Use native controls.",
  components: {
    Column: {
      schema: z.object({ children: A2UIChildListSchema }),
      allowedChildren: ["Input", "Toggle"],
      presenter: ({ props, renderChild }) => (
        <>
          {props.children?.map((child) =>
            renderChild(child.id, child.basePath),
          )}
        </>
      ),
    },
    Input: {
      schema: z.object({
        value: A2UIDynamicStringSchema,
        action: A2UIActionSchema,
      }),
      checkable: true,
      presenter: ({ props, dispatch, accessibility }) => {
        const value: string | undefined = props.value;
        props.setValue?.("Ada");
        // @ts-expect-error The string setter rejects booleans.
        props.setValue?.(true);
        dispatch(props.action);
        return (
          <TextInput
            accessibilityLabel={accessibility?.label}
            value={value}
            onChangeText={props.setValue}
          />
        );
      },
    },
    Toggle: {
      schema: z.object({ value: A2UIDynamicBooleanSchema }),
      presenter: ({ props }) => {
        props.setValue?.(true);
        return <Text>{String(props.value)}</Text>;
      },
    },
    Status: {
      schema: z.object({
        tone: z.union([z.enum(["normal", "muted"]), A2UIDataBindingSchema]),
        checks: A2UIDynamicStringSchema,
      }),
      presenter: ({ props }) => {
        const tone: "normal" | "muted" | undefined = props.tone;
        const checks: string | undefined = props.checks;
        props.setTone?.("normal");
        props.setChecks?.("Ready");
        // @ts-expect-error The custom union setter retains its enum constraint.
        props.setTone?.("other");
        return (
          <Text>
            {tone}
            {checks}
          </Text>
        );
      },
    },
  },
  functions: [
    defineA2UIFunction({
      name: "readPreference",
      args: z.object({ name: z.string() }),
      returnType: "string",
      allowedCallers: "agentOnly",
      execute: ({ name }) => name.trim(),
    }),
    defineA2UIFunction({
      name: "remoteCheck",
      args: z.object({ value: z.string() }),
      returnType: "validationResult",
    }),
  ],
});
const messages = [
  {
    version: "1.0",
    createSurface: {
      surfaceId: "form",
      catalogId: catalog.id,
      components: [{ id: "root", component: "Column", children: [] }],
      dataModel: { name: "Ada" },
    },
  },
] as const satisfies readonly A2UIMessage[];
const engine: A2UIEngine = createPinnedEngine({
  catalogs: [catalog],
  onRendererMessage: (message: A2UIRendererToAgentMessage) => {
    void message;
  },
});
const pinned: PinnedEngine = createA2UIEngine({ catalogs: [catalog] });
engine.applyMessages(messages);
const version: "1.0" | undefined = engine.getSurface("form")?.version;
const defaultCatalog: string | undefined = engine.getSurface("form")?.catalogId;
const model = engine.getRendererDataModel(["form"]);
const document = exportA2UIV1CatalogSchema(catalog);
engine.getRendererCapabilities({
  agentCapabilities: { "1.0": { acceptsInlineCatalogs: true } },
  inlineCatalogs: [document],
});
void [pinned, version, defaultCatalog, model];
// @ts-expect-error The current API has no legacy action callback.
createA2UIEngine({ catalogs: [catalog], onAction: () => {} });
const oldMessage: A2UIMessage = {
  // @ts-expect-error Wire 0.9 is selected through the legacy entry.
  version: "v0.9",
  deleteSurface: { surfaceId: "form" },
};
void oldMessage;
void (
  <A2UISurface
    // @ts-expect-error Legacy engines cannot be passed to a 1.0 surface.
    engine={createLegacyEngine({ catalogs: [] })}
    surfaceId="form"
  />
);
const harness = createA2UITestHarness({ catalogs: [catalog] });
harness.engine.applyMessages(messages);
const outbound: readonly A2UIRendererToAgentMessage[] =
  harness.getRendererMessages();
void outbound;
export function View() {
  const current = useA2UIEngine({ catalogs: [catalog] });
  return (
    <A2UIProvider engine={current}>
      <Reader />
      <A2UISurface surfaceId="form" />
    </A2UIProvider>
  );
}
function Reader() {
  const surface = useA2UISurface("form");
  const version: "1.0" | undefined = surface?.version;
  return <Text>{version}</Text>;
}
void (<A2UIRenderer catalogs={[catalog]} messages={messages} />);
void (<A2UIRenderer engine={engine} />);
