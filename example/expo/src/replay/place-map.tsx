import { Pressable, Text, View } from "react-native";
import { placeSchema } from "./contract.mjs";
import { useChatColors } from "./colors";
import type { z } from "zod";

export type Place = z.output<typeof placeSchema>;
export type PlaceMapProps = {
  places: Place[];
  selectedPlaceId?: string;
  onSelect?: (id: string) => void;
};

export function PlaceMap({ places, selectedPlaceId, onSelect }: PlaceMapProps) {
  const colors = useChatColors();
  const selected = places.find((place) => place.id === selectedPlaceId);
  return (
    <View
      style={{ padding: 16, backgroundColor: colors.surface, borderRadius: 16 }}
    >
      <Text style={{ color: colors.text }}>
        {selected
          ? `Selected on map: ${selected.name}`
          : "Map preview is available in the native app."}
      </Text>
      {places.map((place, index) => (
        <Pressable
          key={place.id}
          accessibilityRole="button"
          accessibilityState={{ selected: place.id === selectedPlaceId }}
          onPress={() => onSelect?.(place.id)}
          style={{ minHeight: 44, justifyContent: "center" }}
        >
          <Text style={{ color: colors.accentText }}>
            {index + 1}. {place.name}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
