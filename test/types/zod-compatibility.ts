import { z } from "zod";
import { z as oldZod } from "zod/v3";
import { defineA2UIComponent } from "a2ui-react-native-renderer";
import { defineA2UIComponent as defineLegacyComponent } from "a2ui-react-native-renderer/v0_9";

type CurrentSchema = Parameters<typeof defineA2UIComponent>[0]["schema"];
type LegacySchema = Parameters<typeof defineLegacyComponent>[0]["schema"];

const current: CurrentSchema = z.object({ text: z.string() });
const legacy: LegacySchema = z.object({ text: z.string() });
// @ts-expect-error Zod 3 schemas are not accepted by the current protocol API.
const oldCurrent: CurrentSchema = oldZod.object({ text: oldZod.string() });
// @ts-expect-error Legacy wire support still requires patched Zod 4 schemas.
const oldLegacy: LegacySchema = oldZod.object({ text: oldZod.string() });
void [current, legacy, oldCurrent, oldLegacy];
