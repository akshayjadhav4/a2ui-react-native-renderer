import {
  Button,
  Column,
  Host,
  Text,
  TextInput,
  useNativeState,
} from "@expo/ui";
import {
  createA2UIEngine as createLegacyEngine,
  A2UISurface as LegacySurface,
  type A2UIUserAction,
} from "a2ui-react-native-renderer/v0_9";
import { useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import {
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type ComponentRef,
} from "react";
import {
  Keyboard,
  Pressable,
  Platform,
  ScrollView,
  StyleSheet,
  Text as NativeText,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import {
  KeyboardAvoidingView,
  KeyboardProvider,
  useKeyboardState,
} from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AgentRunError } from "../agent/http-agent.mjs";
import { streamGeminiReply } from "../agent/client";
import { geminiErrorMessage, MAX_PROMPT_LENGTH } from "../agent/stream.mjs";
import { playgroundCatalog } from "./playground-presenters";
import { AssistantMarkdown } from "./assistant-markdown";

import { A2UISurface, createA2UIEngine } from "a2ui-react-native-renderer/v1";
import {
  legacyReplayCatalog,
  placeCatalog,
  ReplayListScrollContext,
  replayV1Catalog,
} from "./catalog";
import { ChatIconButton, GlassPill, useChatGlass } from "./chat-chrome";
import { useChatColors } from "./colors";
import { PlaygroundMenu } from "./playground-menu";
import { REPLAY_CATALOG_ID } from "./contract.mjs";
import {
  createReplayFollowup,
  type ReplayVersion,
} from "./shortlist-fixture.mjs";
import { replayAvailability, replayFunctions } from "./replay-functions.mjs";
import { replayFixtures } from "./replay-fixtures";
import {
  REPLAY_PROMPT,
  streamRestaurantDemo,
} from "./stream-restaurant-demo.mjs";

const versions = ["v0.9", "v0.9.1", "1.0"] as const;
type Session =
  ReturnType<typeof createA2UIEngine> | ReturnType<typeof createLegacyEngine>;
type ChatMode = "restaurant-demo" | "gemini";
type GeminiAction = NonNullable<
  Parameters<typeof streamGeminiReply>[0]["action"]
>;
type Turn = {
  prompt: string;
  action?: GeminiAction;
  surfaceId: string;
  followupId?: string;
  geminiSurfaceIds?: string[];
  errorMessage?: string;
  markdown: string;
  status: "streaming" | "complete" | "error";
};
type Conversation = { session: Session; turns: Turn[] };

function SessionSurface({
  engine,
  surfaceId,
}: {
  engine: Session;
  surfaceId: string;
}) {
  return "getRendererDataModel" in engine ? (
    <A2UISurface engine={engine} surfaceId={surfaceId} />
  ) : (
    <LegacySurface engine={engine} surfaceId={surfaceId} />
  );
}

export function AgentChat() {
  return (
    <KeyboardProvider>
      <ChatScreen />
    </KeyboardProvider>
  );
}

function ChatScreen() {
  const router = useRouter();
  const colors = useChatColors();
  const glass = useChatGlass();
  const insets = useSafeAreaInsets();
  const keyboardVisible = useKeyboardState((state) => state.isVisible);
  const dockBottom = keyboardVisible ? 10 : Math.max(12, insets.bottom);
  const list = useRef<ComponentRef<typeof ScrollView>>(null);
  const scrollMetrics = useRef({
    contentHeight: 0,
    viewportHeight: 0,
    offset: 0,
  });
  const activeSession = useRef<Session>(null);
  const request = useRef<AbortController>(null);
  const geminiPrompts = useRef(new Map<string, string>());
  const nextRun = useRef(0);
  const threadNumber = useRef(0);
  const chatId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const draft = useNativeState("");
  const [hasDraft, setHasDraft] = useState(false);
  const [mode, setMode] = useState<ChatMode>("restaurant-demo");
  const checks = useRef(new Set<ReturnType<typeof setTimeout>>());
  const [streaming, setStreaming] = useState(false);
  const [conversation, setConversation] = useState<Conversation>();
  const [showLatest, setShowLatest] = useState(false);
  const [scrollingResults, setScrollingResults] = useState(false);
  const [version, setVersion] = useState<ReplayVersion>("1.0");

  function updateLatestButton() {
    const { contentHeight, viewportHeight, offset } = scrollMetrics.current;
    setShowLatest(
      viewportHeight > 0 && contentHeight - viewportHeight - offset > 56,
    );
  }

  function onScroll({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) {
    scrollMetrics.current.offset = Math.max(0, nativeEvent.contentOffset.y);
    updateLatestButton();
  }

  function jumpToLatest() {
    list.current?.scrollToEnd({ animated: false });
  }

  function addTurn(
    session: Session,
    version: ReplayVersion,
    prompt: string,
    retryId?: string,
    action?: GeminiAction,
  ) {
    const turnMode = action ? "gemini" : mode;
    const surfaceId = `run-${++nextRun.current}`;
    const turn: Turn = {
      prompt,
      action,
      surfaceId,
      markdown: "",
      status: "streaming",
    };
    if (retryId) {
      const previous = conversation?.turns.find(
        (item) => item.surfaceId === retryId,
      );
      for (const id of previous?.geminiSurfaceIds ?? [retryId]) {
        geminiPrompts.current.delete(id);
        if (session.getSurface(id)) {
          session.applyMessage({ version, deleteSurface: { surfaceId: id } });
        }
      }
    }
    setConversation((current) =>
      current?.session === session
        ? {
            session,
            turns: retryId
              ? current.turns.map((item) =>
                  item.surfaceId === retryId ? turn : item,
                )
              : [...current.turns, turn],
          }
        : current,
    );

    const controller = new AbortController();
    request.current = controller;
    setStreaming(true);
    function updateTurn(update: (turn: Turn) => Turn) {
      if (controller.signal.aborted || activeSession.current !== session)
        return;
      setConversation((current) =>
        current?.session === session
          ? {
              session,
              turns: current.turns.map((item) =>
                item.surfaceId === surfaceId ? update(item) : item,
              ),
            }
          : current,
      );
    }

    const appendText = (delta: string) =>
      updateTurn((item) => ({ ...item, markdown: item.markdown + delta }));
    const acceptOperation = (operation: unknown) => {
      if (!controller.signal.aborted && activeSession.current === session) {
        session.applyMessage(operation);
      }
    };
    const geminiSurfaces = new Map<string, string>();
    const run =
      turnMode === "restaurant-demo"
        ? streamRestaurantDemo({
            surfaceId,
            operations: replayFixtures[version],
            signal: controller.signal,
            appendText,
            applyOperation: acceptOperation,
          })
        : streamGeminiReply({
            threadId: `chat-${chatId}-${threadNumber.current}`,
            runId: surfaceId,
            prompt,
            action,
            signal: controller.signal,
            appendText,
            applyOperation(operation) {
              if (
                controller.signal.aborted ||
                activeSession.current !== session
              )
                return;
              if (typeof operation !== "object" || !operation) return;
              const kind = Object.keys(operation).find(
                (key) => key !== "version",
              );
              const body = kind && (operation as Record<string, unknown>)[kind];
              if (
                !kind ||
                !body ||
                typeof body !== "object" ||
                !("surfaceId" in body) ||
                typeof body.surfaceId !== "string"
              )
                return;
              const sourceId = body.surfaceId;
              let id = geminiSurfaces.get(sourceId);
              if (kind === "createSurface" && !id) {
                id = `${surfaceId}-ui-${geminiSurfaces.size + 1}`;
                geminiSurfaces.set(sourceId, id);
                updateTurn((item) => ({
                  ...item,
                  geminiSurfaceIds: [...geminiSurfaces.values()],
                }));
              }
              if (id)
                acceptOperation({
                  version: "1.0",
                  [kind]: { ...body, surfaceId: id },
                });
            },
          });
    void run
      .then(() => {
        if (controller.signal.aborted || activeSession.current !== session)
          return;
        for (const id of geminiSurfaces.values())
          geminiPrompts.current.set(id, prompt);
        updateTurn((item) => ({ ...item, status: "complete" }));
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || activeSession.current !== session)
          return;
        for (const id of geminiSurfaces.values()) {
          geminiPrompts.current.delete(id);
          if (session.getSurface(id))
            session.applyMessage({
              version: "1.0",
              deleteSurface: { surfaceId: id },
            });
        }
        updateTurn((item) => ({
          ...item,
          ...(turnMode === "gemini" ? { geminiSurfaceIds: [] } : {}),
          status: "error",
          errorMessage:
            turnMode === "restaurant-demo"
              ? "Restaurant Demo couldn’t complete this reply."
              : geminiErrorMessage(
                  error instanceof AgentRunError ? error.code : undefined,
                ),
        }));
      })
      .finally(() => {
        if (request.current === controller) {
          request.current = null;
          setStreaming(false);
        }
      });
  }

  function playReplay(retryId?: string) {
    const session = activeSession.current;
    if (!session || request.current) return;
    addTurn(session, version, REPLAY_PROMPT, retryId);
  }

  function sendGeminiReply(
    prompt: string = draft.get(),
    retryId?: string,
    action?: GeminiAction,
  ) {
    const session = activeSession.current;
    const text = prompt.trim();
    if (!session || request.current || !text) return;
    if (!retryId && !action) {
      draft.set("");
      setHasDraft(false);
    }
    Keyboard.dismiss();
    addTurn(session, "1.0", text, retryId, action);
  }

  function reset(nextVersion = version, nextMode = mode) {
    Keyboard.dismiss();
    draft.set("");
    setHasDraft(false);
    request.current?.abort();
    request.current = null;
    setStreaming(false);
    scrollMetrics.current.offset = 0;
    scrollMetrics.current.contentHeight = 0;
    setShowLatest(false);
    activeSession.current?.dispose();
    geminiPrompts.current.clear();
    for (const check of checks.current) clearTimeout(check);
    checks.current.clear();
    const followups = new Map<string, string>();
    const pendingChoices = new Map<
      string,
      { surfaceId: string; placeId: string }
    >();
    function onAction({
      surfaceId,
      name,
      context,
    }: Pick<A2UIUserAction, "surfaceId" | "name" | "context">) {
      if (activeSession.current !== session) return;
      if (name === "dismiss") {
        session.applyMessage({
          version: nextVersion,
          deleteSurface: { surfaceId },
        });
        return;
      }
      if (typeof context.placeId !== "string") return;
      if (name === "focus" || name === "choose") {
        session.applyMessage({
          version: nextVersion,
          updateDataModel: {
            surfaceId,
            path: "/selectedPlaceId",
            value: context.placeId,
          },
        });
      }
      if (name !== "choose") return;
      Keyboard.dismiss();
      if (nextVersion === "1.0" && "getRendererDataModel" in session) {
        const model = session.getRendererDataModel([surfaceId])?.surfaces[
          surfaceId
        ];
        const preference = model?.preference;
        const functionCallId = `preference-${++nextRun.current}`;
        pendingChoices.set(functionCallId, {
          surfaceId,
          placeId: context.placeId,
        });
        session.applyMessage({
          version: "1.0",
          callRendererFunction: {
            functionCallId,
            surfaceId,
            callFunction: {
              "@call": "describePreference",
              catalogId: REPLAY_CATALOG_ID,
              args: { text: typeof preference === "string" ? preference : "" },
            },
          },
        });
        return;
      }
      showFollowup(surfaceId, context.placeId, context.preference);
    }

    function showFollowup(
      surfaceId: string,
      placeId: string,
      preference: unknown,
    ) {
      const followupId = `followup-${++nextRun.current}`;
      const operations = createReplayFollowup(
        followupId,
        session.getSurface(surfaceId)?.dataModel,
        placeId,
        preference,
        nextVersion,
      );
      if (operations.length === 0) return;
      const previousId = followups.get(surfaceId);
      if (previousId && session.getSurface(previousId)) {
        session.applyMessage({
          version: nextVersion,
          deleteSurface: { surfaceId: previousId },
        });
      }
      followups.set(surfaceId, followupId);
      for (const operation of operations) session.applyMessage(operation);
      setConversation((current) =>
        current?.session === session
          ? {
              session,
              turns: current.turns.map((turn) =>
                turn.surfaceId === surfaceId ? { ...turn, followupId } : turn,
              ),
            }
          : current,
      );
    }
    const session: Session =
      nextMode === "gemini"
        ? createA2UIEngine({
            catalogs: [playgroundCatalog],
            onRendererMessage(message) {
              if (activeSession.current !== session || !("action" in message))
                return;
              const { name, surfaceId, sourceComponentId, context } =
                message.action;
              const prompt = geminiPrompts.current.get(surfaceId);
              if (name === "submit" && prompt && session.getSurface(surfaceId))
                sendGeminiReply(prompt, undefined, {
                  name,
                  surfaceId,
                  sourceComponentId,
                  context,
                });
            },
          })
        : nextVersion === "1.0"
          ? createA2UIEngine({
              catalogs: [
                { ...replayV1Catalog, functions: replayFunctions },
                placeCatalog,
              ],
              onRendererMessage(message) {
                if (activeSession.current !== session) return;
                if ("rendererFunctionResponse" in message) {
                  const response = message.rendererFunctionResponse;
                  const choice = pendingChoices.get(response.functionCallId);
                  if (!choice) return;
                  pendingChoices.delete(response.functionCallId);
                  showFollowup(
                    choice.surfaceId,
                    choice.placeId,
                    "value" in response ? response.value : "",
                  );
                }
                if ("action" in message) onAction(message.action);
                if ("callAgentFunction" in message) {
                  const response = replayAvailability(
                    message.callAgentFunction,
                  );
                  const timer = setTimeout(() => {
                    checks.current.delete(timer);
                    if (activeSession.current === session)
                      session.applyMessage(response);
                  }, 650);
                  checks.current.add(timer);
                }
              },
            })
          : createLegacyEngine({ catalogs: [legacyReplayCatalog], onAction });
    activeSession.current = session;
    setVersion(nextVersion);
    setMode(nextMode);
    threadNumber.current += 1;
    nextRun.current = 0;
    setConversation({ session, turns: [] });
    list.current?.scrollTo({ y: 0, animated: false });
    setScrollingResults(false);
  }

  const initialize = useEffectEvent(() => reset());

  useEffect(() => {
    const pendingChecks = checks.current;
    const initialFrame = requestAnimationFrame(() => {
      if (activeSession.current === null) initialize();
    });
    return () => {
      cancelAnimationFrame(initialFrame);
      for (const check of pendingChecks) clearTimeout(check);
      pendingChecks.clear();
      request.current?.abort();
      request.current = null;
      activeSession.current?.dispose();
      activeSession.current = null;
    };
  }, []);

  return (
    <KeyboardAvoidingView
      automaticOffset
      behavior="padding"
      style={[styles.screen, { backgroundColor: colors.background }]}
    >
      <StatusBar style="auto" />
      <ReplayListScrollContext.Provider value={setScrollingResults}>
        <View style={[styles.fill, { paddingTop: insets.top + 60 }]}>
          <View style={styles.fill}>
            <ScrollView
              ref={list}
              style={styles.fill}
              scrollEnabled={!scrollingResults}
              contentContainerStyle={[
                styles.transcript,
                { paddingTop: 14, paddingBottom: 16 },
              ]}
              contentInsetAdjustmentBehavior="never"
              automaticallyAdjustKeyboardInsets={false}
              keyboardShouldPersistTaps="handled"
              onContentSizeChange={(_, height) => {
                scrollMetrics.current.contentHeight = height;
                updateLatestButton();
              }}
              onLayout={(event) => {
                scrollMetrics.current.viewportHeight =
                  event.nativeEvent.layout.height;
                updateLatestButton();
              }}
              onScroll={onScroll}
              onScrollBeginDrag={Keyboard.dismiss}
              scrollEventThrottle={16}
            >
              {conversation?.turns.map(
                ({
                  prompt,
                  action,
                  surfaceId,
                  followupId,
                  geminiSurfaceIds,
                  markdown,
                  status,
                  errorMessage,
                }) => (
                  <View key={surfaceId} style={styles.turn}>
                    <View
                      style={[
                        styles.bubble,
                        { backgroundColor: colors.bubble },
                      ]}
                    >
                      <NativeText style={{ color: colors.text, fontSize: 16 }}>
                        {action ? "Submitted form" : prompt}
                      </NativeText>
                    </View>
                    {markdown ? (
                      <AssistantMarkdown color={colors.text}>
                        {markdown}
                      </AssistantMarkdown>
                    ) : null}
                    {status === "streaming" && !markdown && (
                      <Host matchContents ignoreSafeArea="all">
                        <Text textStyle={{ color: colors.muted }}>
                          Waiting for a reply…
                        </Text>
                      </Host>
                    )}
                    {status === "error" && (
                      <View
                        style={styles.turn}
                        accessibilityLiveRegion="polite"
                      >
                        <Host
                          matchContents={{ vertical: true }}
                          ignoreSafeArea="all"
                        >
                          <Text textStyle={{ color: colors.muted }}>
                            {errorMessage}
                          </Text>
                        </Host>
                        <Host
                          matchContents
                          seedColor={colors.accent}
                          ignoreSafeArea="all"
                        >
                          <Button
                            label="Retry"
                            variant="outlined"
                            disabled={streaming}
                            onPress={() =>
                              mode === "gemini"
                                ? sendGeminiReply(prompt, surfaceId, action)
                                : playReplay(surfaceId)
                            }
                          />
                        </Host>
                      </View>
                    )}
                    {(mode === "gemini"
                      ? (geminiSurfaceIds ?? [])
                      : [surfaceId]
                    ).map((id) => (
                      <SessionSurface
                        key={id}
                        engine={conversation.session}
                        surfaceId={id}
                      />
                    ))}
                    {followupId && (
                      <SessionSurface
                        engine={conversation.session}
                        surfaceId={followupId}
                      />
                    )}
                  </View>
                ),
              )}
            </ScrollView>
            {showLatest && (
              <GlassPill glass={glass} style={styles.latest}>
                <ChatIconButton
                  label="Scroll to latest message"
                  icon={{
                    ios: "arrow.down",
                    android: "arrow_downward",
                    web: "arrow_downward",
                  }}
                  onPress={jumpToLatest}
                />
              </GlassPill>
            )}
          </View>
          <View
            pointerEvents="box-none"
            style={[styles.header, { top: insets.top + 6 }]}
          >
            <GlassPill glass={glass} style={styles.titlePill}>
              <Host matchContents ignoreSafeArea="all">
                <Column spacing={2}>
                  <Text
                    textStyle={{
                      color: colors.text,
                      fontSize: 16,
                      fontWeight: "700",
                    }}
                  >
                    A2UI Playground
                  </Text>
                  <Text textStyle={{ color: colors.muted, fontSize: 12 }}>
                    {mode === "gemini"
                      ? "Gemini · A2UI 1.0"
                      : `Restaurant Demo · A2UI ${version.replace(/^v/, "")}`}
                  </Text>
                </Column>
              </Host>
            </GlassPill>
            <PlaygroundMenu
              glass={glass}
              actions={[
                {
                  id: "switch",
                  title:
                    mode === "gemini"
                      ? "Switch to Restaurant Demo"
                      : "Switch to Gemini",
                  image: "arrow.left.arrow.right",
                },
                ...(mode === "restaurant-demo"
                  ? [
                      {
                        id: "version",
                        title: "Restaurant Demo version",
                        image: "list.bullet" as const,
                        subactions: versions.map((option) => ({
                          id: option,
                          title: `A2UI ${option.replace(/^v/, "")}`,
                          state:
                            version === option
                              ? ("on" as const)
                              : ("off" as const),
                        })),
                      },
                    ]
                  : []),
                {
                  id: "reset",
                  title: "Reset chat",
                  image: "arrow.counterclockwise",
                },
                {
                  id: "showcase",
                  title: "Renderer showcase",
                  image: "square.grid.2x2",
                },
              ]}
              onAction={(id) => {
                const nextVersion = versions.find((option) => option === id);
                if (nextVersion && nextVersion !== version) reset(nextVersion);
                if (id === "switch")
                  reset(
                    version,
                    mode === "gemini" ? "restaurant-demo" : "gemini",
                  );
                if (id === "reset") reset();
                if (id === "showcase") router.push("./showcase");
              }}
            />
          </View>
          <View
            pointerEvents="box-none"
            style={[styles.dock, { paddingBottom: dockBottom }]}
          >
            {mode === "restaurant-demo" && !conversation?.turns.length && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={REPLAY_PROMPT}
                accessibilityHint="Sends the preset prompt using Replay"
                disabled={!conversation}
                onPress={() => playReplay()}
                style={({ pressed }) => [
                  styles.suggestion,
                  {
                    backgroundColor: pressed ? colors.bubble : colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Host matchContents ignoreSafeArea="all" pointerEvents="none">
                  <Text textStyle={{ color: colors.text, fontSize: 14 }}>
                    {REPLAY_PROMPT}
                  </Text>
                </Host>
              </Pressable>
            )}
            <GlassPill glass={glass} style={styles.composer}>
              <Host
                matchContents={{ vertical: true }}
                ignoreSafeArea="all"
                style={styles.fill}
              >
                <TextInput
                  readOnly={mode === "restaurant-demo"}
                  value={draft}
                  maxLength={MAX_PROMPT_LENGTH}
                  onChangeText={(value) => setHasDraft(Boolean(value.trim()))}
                  onSubmitEditing={() => {
                    if (mode === "gemini") sendGeminiReply();
                  }}
                  returnKeyType="send"
                  accessibilityLabel={
                    mode === "gemini"
                      ? "Gemini message composer"
                      : "Restaurant Demo message composer"
                  }
                  placeholder={
                    mode === "gemini"
                      ? "Describe the UI you want"
                      : conversation?.turns.length
                        ? "Restaurant Demo"
                        : "Select a suggested prompt"
                  }
                  placeholderTextColor={colors.muted}
                  style={{
                    width: "100%",
                    paddingHorizontal: 12,
                    ...(Platform.OS === "android"
                      ? { paddingVertical: 12 }
                      : { height: 46 }),
                  }}
                  textStyle={{ color: colors.text, fontSize: 15 }}
                />
              </Host>
              <ChatIconButton
                label="Send"
                icon={{
                  ios: "arrow.up",
                  android: "arrow_upward",
                  web: "arrow_upward",
                }}
                onPress={() => sendGeminiReply()}
                disabled={
                  mode !== "gemini" || !hasDraft || streaming || !conversation
                }
                primary
              />
            </GlassPill>
          </View>
        </View>
      </ReplayListScrollContext.Provider>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  fill: { flex: 1 },
  header: {
    position: "absolute",
    alignSelf: "center",
    width: "100%",
    maxWidth: 680,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
  },
  titlePill: { minHeight: 46, paddingHorizontal: 16, justifyContent: "center" },
  transcript: {
    width: "100%",
    maxWidth: 640,
    alignSelf: "center",
    paddingHorizontal: 20,
    gap: 28,
  },
  turn: { gap: 13 },
  bubble: {
    alignSelf: "flex-end",
    maxWidth: "84%",
    paddingHorizontal: 15,
    paddingVertical: 11,
    borderRadius: 22,
    borderBottomRightRadius: 8,
    marginBottom: 3,
  },
  dock: {
    alignSelf: "center",
    width: "100%",
    maxWidth: 640,
    paddingHorizontal: 16,
    gap: 9,
  },
  latest: { position: "absolute", alignSelf: "center", bottom: 9 },
  suggestion: {
    alignSelf: "flex-start",
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 14,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
  },
  composer: {
    minHeight: 58,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
  },
});
