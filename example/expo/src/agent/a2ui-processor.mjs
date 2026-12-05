import {
  A2uiGenerator,
  CatalogConfig,
  DirectJsonFormatFactory,
  InMemoryCatalogProvider,
} from "@a2ui/agent";

import { exportA2UIV1CatalogSchema as exportCatalogSchema } from "a2ui-react-native-renderer/catalog-schema";
import {
  PLAYGROUND_CATALOG_ID,
  basicComponentDescriptions,
  playgroundChecks,
  playgroundSchemas,
} from "./playground-catalog.mjs";

const document = exportCatalogSchema({
  id: PLAYGROUND_CATALOG_ID,
  instructions: [
    'Bind editable values with objects such as {"@path":"/name"} and initialize the matching data model entries with the types in the schema.',
    'For a form submission, use action.event.name "submit" and put field bindings in action.event.context, for example {"name":{"@path":"/name"}}.',
  ].join(" "),
  components: Object.fromEntries(
    Object.entries(basicComponentDescriptions).map(([name, description]) => [
      name,
      {
        schema: playgroundSchemas[name],
        description,
        checkable: playgroundChecks.has(name),
      },
    ]),
  ),
});

const generator = new A2uiGenerator(
  [new CatalogConfig(new InMemoryCatalogProvider(document).load())],
  undefined,
  new DirectJsonFormatFactory(),
);

export function createA2uiProcessor() {
  return generator.createProcessor({
    "1.0": { supportedCatalogIds: [document.catalogId] },
  });
}
