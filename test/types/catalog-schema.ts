import { z } from "zod";

import {
  exportA2UICatalogSchema,
  exportA2UIV1CatalogSchema,
} from "a2ui-react-native-renderer/catalog-schema";
import {
  defineA2UICatalog,
  defineA2UIComponent,
} from "a2ui-react-native-renderer/v0_9";

const catalog = defineA2UICatalog({
  id: "https://example.com/a2ui/catalog/v1",
  components: {
    Label: defineA2UIComponent({
      schema: z.object({ text: z.string() }),
      presenter: () => null,
    }),
  },
});

const document = exportA2UICatalogSchema(catalog);
document.catalogId.toUpperCase();
document.$id.toUpperCase();

// @ts-expect-error The exporter requires an A2UI catalog.
exportA2UICatalogSchema({ id: "not-a-catalog" });

exportA2UICatalogSchema(
  defineA2UICatalog({
    id: "urn:theme:public",
    themeSchema: z.object({ color: z.string() }),
    components: {
      Label: {
        schema: z.object({ text: z.string() }),
        presenter: ({ theme }) => {
          theme?.color.toUpperCase();
          return null;
        },
      },
    },
  }),
);

const versionedDocument = exportA2UIV1CatalogSchema({
  id: "urn:example:catalog",
  instructions: "Use the label to show a status.",
  components: {
    Label: {
      schema: z.object({ text: z.string() }),
      presenter: () => null,
      allowedParents: ["Surface"],
    },
  },
  functions: [
    {
      name: "getStatus",
      args: z.object({ id: z.string() }),
      returnType: "string",
      allowedCallers: "rendererOrAgent",
      execute: ({ id }: { id: string }) => id,
    },
  ],
});
versionedDocument.protocolVersion satisfies "1.0";
versionedDocument.instructions?.toUpperCase();
