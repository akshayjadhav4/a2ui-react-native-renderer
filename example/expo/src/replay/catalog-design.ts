export const catalogDesign = {
  spacing: { compact: 6, inline: 8, stack: 12, inset: 16 },
  radius: { control: 12, card: 16 },
  type: { caption: 13, label: 14, body: 16 },
  controlHeight: 48,
} as const;

export function catalogMarkdownStyle(color: string) {
  return {
    h1: {
      color,
      fontSize: 25,
      fontWeight: "700" as const,
      marginTop: 0,
      marginBottom: 4,
    },
    h2: {
      color,
      fontSize: 20,
      fontWeight: "700" as const,
      marginTop: 0,
      marginBottom: 4,
    },
    h3: {
      color,
      fontSize: 17,
      fontWeight: "600" as const,
      marginTop: 0,
      marginBottom: 4,
    },
  };
}
