import {
  REPLAY_DELAY,
  REPLAY_DETAIL,
  REPLAY_INTRO,
} from "./shortlist-fixture.mjs";

/**
 * @typedef {{
 *   version: import("./shortlist-fixture.mjs").ReplayVersion;
 * } & Record<string, unknown>} ReplayOperation
 */

/** @param {string} text */
export function parseReplayFixture(text) {
  return text
    .trim()
    .split(/\r?\n/)
    .map((line) => /** @type {ReplayOperation} */ (JSON.parse(line)));
}

/** @param {ReplayOperation} operation @param {string} surfaceId */
function forSurface(operation, surfaceId) {
  const { version, ...payload } = operation;
  const [[kind, body]] = Object.entries(payload);
  return { version, [kind]: { .../** @type {object} */ (body), surfaceId } };
}

export const REPLAY_PROMPT = "Find vegetarian dinner spots in Bandra";

/**
 * @param {{
 *   surfaceId: string;
 *   operations: readonly ReplayOperation[];
 *   signal: AbortSignal;
 *   appendText: (delta: string) => void;
 *   applyOperation: (operation: unknown) => void;
 * }} run
 */
export async function streamRestaurantDemo({
  surfaceId,
  operations,
  signal,
  appendText,
  applyOperation,
}) {
  if (signal.aborted) return;
  appendText(REPLAY_INTRO);
  for (const operation of operations.slice(0, -1)) {
    applyOperation(forSurface(operation, surfaceId));
  }

  await new Promise((resolve) => {
    const timer = setTimeout(finish, REPLAY_DELAY);
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve(undefined);
    }
    if (signal.aborted) finish();
    else signal.addEventListener("abort", finish, { once: true });
  });
  if (signal.aborted) return;

  appendText(REPLAY_DETAIL);
  const lastOperation = operations.at(-1);
  if (lastOperation) applyOperation(forSurface(lastOperation, surfaceId));
}
