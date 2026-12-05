import type { A2UIEngineSnapshot } from "./types.js";
import type { A2UIRendererError } from "../errors/types.js";

export function createEngineSnapshot(
  revision: number,
  surfaceIds: readonly string[],
  surfaceErrors: ReadonlyMap<string, A2UIRendererError>,
  errors: readonly A2UIRendererError[],
  previous?: A2UIEngineSnapshot,
): A2UIEngineSnapshot {
  return Object.freeze({
    revision,
    surfaceIds: stableList(surfaceIds, previous?.surfaceIds),
    failedSurfaceIds: stableMapKeys(surfaceErrors, previous?.failedSurfaceIds),
    errorCount: errors.length,
  });
}

function stableList(
  current: readonly string[],
  previous: readonly string[] | undefined,
): readonly string[] {
  if (
    previous?.length === current.length &&
    current.every((value, index) => previous[index] === value)
  ) {
    return previous;
  }
  return current;
}

function stableMapKeys(
  map: ReadonlyMap<string, unknown>,
  previous: readonly string[] | undefined,
): readonly string[] {
  if (previous?.length === map.size) {
    let index = 0;
    let unchanged = true;
    for (const key of map.keys()) {
      if (previous[index] !== key) {
        unchanged = false;
        break;
      }
      index += 1;
    }

    if (unchanged) {
      return previous;
    }
  }

  return Object.freeze(Array.from(map.keys()));
}
