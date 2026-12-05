import { useColorScheme } from "react-native";

export function useChatColors() {
  return useColorScheme() === "dark"
    ? {
        background: "#161619",
        surface: "#222226",
        border: "#38383F",
        text: "#F6F5F8",
        muted: "#B6B4C0",
        accent: "#C9B9FF",
        onAccent: "#241643",
        accentText: "#D2C4FF",
        bubble: "#333042",
      }
    : {
        background: "#F6F5FA",
        surface: "#FFFFFF",
        border: "#DEDBE8",
        text: "#211D2B",
        muted: "#625C70",
        accent: "#51349B",
        onAccent: "#FFFFFF",
        accentText: "#51349B",
        bubble: "#EAE3FA",
      };
}
