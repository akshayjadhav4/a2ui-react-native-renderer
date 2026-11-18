import { z } from "zod";
import { REPLAY_CATALOG_ID } from "./contract.mjs";

export const REPLAY_INTRO = "Here are two **fictional dinner spots**";
export const REPLAY_DETAIL = " in Bandra, with sample prices per person.";
export const REPLAY_DELAY = 2000;

const firstCard = {
  id: "juniper",
  component: "Card",
  name: { "@path": "/firstName" },
  details: "Modern Indian · Bandra West",
  price: "₹900–₹1,300 per person",
  description: "Shareable vegetable plates and a quiet courtyard for dinner.",
};

const secondCard = {
  id: "tamarind",
  component: "Card",
  name: "Little Tamarind",
  details: "South Indian · Bandra West",
  price: "₹500–₹800 per person",
  description:
    "Crisp dosas, seasonal thalis, and a short list of house chutneys.",
};

const column = (children) => ({ id: "root", component: "Column", children });

export function initialShortlist(surfaceId, card = firstCard) {
  return {
    version: "1.0",
    createSurface: {
      surfaceId,
      catalogId: REPLAY_CATALOG_ID,
      components: [column([card.id]), card],
      dataModel: { firstName: "Juniper Table" },
    },
  };
}

export function extendShortlist(surfaceId, cards = [firstCard, secondCard]) {
  return {
    version: "1.0",
    updateComponents: {
      surfaceId,
      components: [column(cards.map((card) => card.id)), ...cards.slice(1)],
    },
  };
}

/** @typedef {"v0.9" | "v0.9.1" | "1.0"} ReplayVersion */

const followupPlaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  price: z.string(),
});

/**
 * @param {string} surfaceId
 * @param {unknown} dataModel
 * @param {string} placeId
 * @param {unknown} preference
 * @param {ReplayVersion} version
 */
export function createReplayFollowup(
  surfaceId,
  dataModel,
  placeId,
  preference,
  version,
) {
  const model = z
    .object({ places: z.array(followupPlaceSchema) })
    .safeParse(dataModel);
  const place =
    model.success && model.data.places.find((record) => record.id === placeId);
  if (!place) return [];
  const note = typeof preference === "string" ? preference.trim() : "";
  const components = [
    {
      id: "root",
      component: "Card",
      name: `You chose ${place.name}`,
      details: "Your shortlist",
      price: place.price,
      description: note
        ? `Preference noted: ${note}`
        : "Selected for your fictional dinner shortlist.",
      action: { event: { name: "dismiss" } },
    },
  ];
  const surface = { surfaceId, catalogId: REPLAY_CATALOG_ID };
  return version === "1.0"
    ? [{ version, createSurface: { ...surface, components } }]
    : [
        {
          version,
          createSurface: { ...surface, theme: { cardAccent: "#7152B5" } },
        },
        { version, updateComponents: { surfaceId, components } },
      ];
}
