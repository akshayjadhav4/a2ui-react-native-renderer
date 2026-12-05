import { Text } from "react-native";
import { useEffect } from "react";
import { z } from "zod";
import {
  A2UIRenderer,
  A2UISurface,
  defineA2UICatalog,
  useA2UIEngine,
  type A2UIMessage,
  type A2UIRendererToAgentMessage,
} from "a2ui-react-native-renderer";
import {
  A2UIRenderer as LegacyRenderer,
  defineA2UICatalog as defineLegacyCatalog,
  type A2UIMessage as LegacyMessage,
} from "a2ui-react-native-renderer/v0_9";
import {
  exportA2UICatalogSchema,
  exportA2UIV1CatalogSchema,
} from "a2ui-react-native-renderer/catalog-schema";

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

const legacyCatalog = defineLegacyCatalog({
  id: "example.com:app",
  components: {
    Text: {
      schema: z.object({ text: z.string() }),
      presenter: ({ props }) => <Text>{props.text}</Text>,
    },
  },
});

function legacyMessages(version: "v0.9" | "v0.9.1"): LegacyMessage[] {
  return [
    {
      version,
      createSurface: { surfaceId: "welcome", catalogId: legacyCatalog.id },
    },
    {
      version,
      updateComponents: {
        surfaceId: "welcome",
        components: [
          { id: "root", component: "Text", text: "Hello from A2UI" },
        ],
      },
    },
  ];
}

const messages09 = legacyMessages("v0.9");
const messages091 = legacyMessages("v0.9.1");

export function Legacy09UI() {
  return <LegacyRenderer catalogs={[legacyCatalog]} messages={messages09} />;
}

export function Legacy091UI() {
  return <LegacyRenderer catalogs={[legacyCatalog]} messages={messages091} />;
}

void exportA2UIV1CatalogSchema(catalog);
void exportA2UICatalogSchema(legacyCatalog);
