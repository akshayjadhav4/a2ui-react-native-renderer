import { StreamdownText } from "react-native-streamdown";

import type { AssistantMarkdownProps } from "./assistant-markdown";
import { catalogMarkdownStyle } from "./catalog-design";

export function AssistantMarkdown({
  children,
  color,
  catalog,
}: AssistantMarkdownProps) {
  return (
    <StreamdownText
      enableTaskListItemToggle={false}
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
