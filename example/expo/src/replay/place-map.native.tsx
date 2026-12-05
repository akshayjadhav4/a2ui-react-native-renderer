import {
  Camera,
  Map as NativeMap,
  ViewAnnotation,
  type CameraRef,
} from "@maplibre/maplibre-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, StyleSheet, Text, View } from "react-native";
import { useChatColors } from "./colors";
import type { PlaceMapProps } from "./place-map";

const mapStyle = "https://tiles.openfreemap.org/styles/positron";

export function PlaceMap({ places, selectedPlaceId, onSelect }: PlaceMapProps) {
  const colors = useChatColors();
  const camera = useRef<CameraRef>(null);
  const [loaded, setLoaded] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(true);
  const selected = places.find((place) => place.id === selectedPlaceId);
  const focus = selected ?? places[0];
  const longitude = focus?.longitude;
  const latitude = focus?.latitude;

  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (mounted) setReduceMotion(enabled);
      })
      .catch(() => {});
    const subscription = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      setReduceMotion,
    );
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  const bounds = useMemo(() => {
    if (places.length < 2) return undefined;
    const longitudes = places.map((place) => place.longitude);
    const latitudes = places.map((place) => place.latitude);
    return [
      Math.min(...longitudes),
      Math.min(...latitudes),
      Math.max(...longitudes),
      Math.max(...latitudes),
    ] as const;
  }, [places]);

  useEffect(() => {
    if (!loaded || longitude === undefined || latitude === undefined) return;
    const center: [number, number] = [longitude, latitude];
    if (!selected && bounds) {
      camera.current?.fitBounds([...bounds], {
        padding: { top: 38, right: 40, bottom: 38, left: 40 },
        duration: reduceMotion ? 0 : 280,
      });
    } else if (reduceMotion) camera.current?.jumpTo({ center });
    else camera.current?.easeTo({ center, duration: 320 });
  }, [bounds, latitude, loaded, longitude, reduceMotion, selected]);

  if (!focus) return null;

  return (
    <View style={[styles.container, { borderColor: colors.border }]}>
      <NativeMap
        style={styles.map}
        mapStyle={mapStyle}
        onDidFinishLoadingMap={() => setLoaded(true)}
      >
        <Camera
          ref={camera}
          initialViewState={{
            center: [focus.longitude, focus.latitude],
            zoom: 14,
          }}
        />
        {places.map((place, index) => {
          const active = place.id === selectedPlaceId;
          return (
            <ViewAnnotation
              key={place.id}
              id={place.id}
              lngLat={[place.longitude, place.latitude]}
              onPress={() => onSelect?.(place.id)}
            >
              <View
                accessible
                accessibilityLabel={`${index + 1}. ${place.name}`}
                accessibilityState={{ selected: active }}
                style={[
                  styles.pin,
                  { backgroundColor: active ? colors.accent : colors.surface },
                ]}
              >
                <Text
                  style={{
                    color: active ? colors.onAccent : colors.text,
                    fontWeight: "700",
                  }}
                >
                  {index + 1}
                </Text>
              </View>
            </ViewAnnotation>
          );
        })}
      </NativeMap>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    height: 232,
    overflow: "hidden",
    borderRadius: 17,
    borderWidth: StyleSheet.hairlineWidth,
  },
  map: { flex: 1 },
  pin: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 2,
    borderColor: "#7152B5",
    alignItems: "center",
    justifyContent: "center",
  },
});
