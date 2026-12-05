import { Button, Host, Row } from "@expo/ui";
import { DateTimePicker } from "@expo/ui/community/datetime-picker";
import { useState } from "react";
import { Platform, View } from "react-native";

type Props = {
  value: string;
  setValue?: (value: string) => void;
  enableDate: boolean;
  enableTime: boolean;
  min?: string;
  max?: string;
};

function parseDate(value?: string) {
  if (!value) return undefined;
  const localValue = /^\d{2}:\d{2}/.test(value)
    ? `1970-01-01T${value}`
    : /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? `${value}T00:00:00`
      : value;
  const date = new Date(localValue);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function datePart(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function timePart(date: Date) {
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}:00`;
}

export function CatalogDateTime({
  value,
  setValue,
  enableDate,
  enableTime,
  min,
  max,
}: Props) {
  const [open, setOpen] = useState<"date" | "time">();
  const mode =
    enableDate && enableTime ? "datetime" : enableTime ? "time" : "date";
  const toWireValue = (date: Date) =>
    mode === "date"
      ? datePart(date)
      : mode === "time"
        ? timePart(date)
        : date.toISOString();
  const normalize = (date?: Date) => date && parseDate(toWireValue(date));
  const minimumDate = normalize(parseDate(min));
  const upperBound = normalize(parseDate(max));
  const maximumDate =
    minimumDate && upperBound && upperBound < minimumDate
      ? undefined
      : upperBound;
  let date = normalize(parseDate(value) ?? new Date()) ?? new Date();
  if (minimumDate && date < minimumDate) date = minimumDate;
  if (maximumDate && date > maximumDate) date = maximumDate;

  const saveDate = (next: Date) => {
    const comparable = normalize(next);
    if (
      !comparable ||
      (minimumDate && comparable < minimumDate) ||
      (maximumDate && comparable > maximumDate)
    )
      return;
    setValue?.(toWireValue(next));
  };
  if (!enableDate && !enableTime && !value) return null;

  if (Platform.OS === "ios") {
    return (
      <DateTimePicker
        value={date}
        mode={mode}
        display="compact"
        minimumDate={minimumDate}
        maximumDate={maximumDate}
        disabled={!setValue}
        onValueChange={(_, next) => saveDate(next)}
      />
    );
  }

  return (
    <View style={{ gap: 6 }}>
      <Host matchContents={{ vertical: true }} ignoreSafeArea="all">
        <Row spacing={8}>
          {mode !== "time" && (
            <Button
              label={value ? datePart(date) : "Choose date"}
              variant="outlined"
              onPress={() => setOpen("date")}
              disabled={!setValue}
            />
          )}
          {mode !== "date" && (
            <Button
              label={value ? timePart(date).slice(0, 5) : "Choose time"}
              variant="outlined"
              onPress={() => setOpen("time")}
              disabled={!setValue}
            />
          )}
        </Row>
      </Host>
      {open && (
        <DateTimePicker
          value={date}
          mode={open}
          presentation="dialog"
          minimumDate={open === "date" ? minimumDate : undefined}
          maximumDate={open === "date" ? maximumDate : undefined}
          onDismiss={() => setOpen(undefined)}
          onValueChange={(_, next) => {
            setOpen(undefined);
            const combined = new Date(date);
            if (open === "date")
              combined.setFullYear(
                next.getFullYear(),
                next.getMonth(),
                next.getDate(),
              );
            else combined.setHours(next.getHours(), next.getMinutes(), 0, 0);
            saveDate(combined);
          }}
        />
      )}
    </View>
  );
}
