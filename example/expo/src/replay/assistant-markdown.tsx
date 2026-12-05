import { EnrichedMarkdownText } from "react-native-enriched-markdown";
import { catalogMarkdownStyle } from "./catalog-design";

export type AssistantMarkdownProps = {
  children: string;
  color: string;
  catalog?: boolean;
};

export function AssistantMarkdown({
  children,
  color,
  catalog,
}: AssistantMarkdownProps) {
  return (
    <EnrichedMarkdownText
      flavor="github"
      markdown={children}
      markdownStyle={{
        paragraph: { color, fontSize: 16, lineHeight: 23, marginBottom: 0 },
        ...(catalog && catalogMarkdownStyle(color)),
      }}
      selectable
    />
  );
}
