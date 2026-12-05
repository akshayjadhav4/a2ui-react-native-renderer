import Constants from "expo-constants";
import { fetch } from "expo/fetch";
import { Platform } from "react-native";

import { runShortlist } from "./http-agent.mjs";

function agentUrl() {
  const configured = process.env.EXPO_PUBLIC_A2UI_AGENT_ORIGIN;
  if (configured) return new URL("/api/agent", configured).href;
  if (Platform.OS === "web") return "/api/agent";

  if (__DEV__) {
    const origin = globalThis.location?.origin;
    if (origin?.startsWith("http")) return `${origin}/api/agent`;
    const host = Constants.expoConfig?.hostUri;
    if (host) return `http://${host}/api/agent`;
  }
  throw new Error(
    "Set EXPO_PUBLIC_A2UI_AGENT_ORIGIN to reach the agent server.",
  );
}

export async function streamGeminiReply(
  options: Omit<
    Parameters<typeof runShortlist>[0],
    "url" | "fetch" | "hardcoded"
  >,
) {
  return runShortlist({ ...options, url: agentUrl(), fetch, hardcoded: false });
}
