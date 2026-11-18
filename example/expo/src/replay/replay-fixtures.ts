import replay09 from "./fixtures/restaurant-0.9.a2ui.jsonl";
import replay091 from "./fixtures/restaurant-0.9.1.a2ui.jsonl";
import replay10 from "./fixtures/restaurant-1.0.a2ui.jsonl";
import { parseReplayFixture } from "./stream-restaurant-demo.mjs";

export const replayFixtures = {
  "v0.9": parseReplayFixture(replay09),
  "v0.9.1": parseReplayFixture(replay091),
  "1.0": parseReplayFixture(replay10),
};
