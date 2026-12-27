// The rows of a connection log: the line's time, a level glyph and the line; times, colours and spacing come in as props so the file reaches no theme.
import { Fragment } from "react";
import { Text, View } from "react-native";

export type LogRowEntry = {
  id: string;
  /** When it happened, as it is shown. */
  time: string;
  /** Words above the line: its day, where that is another one than the line before. */
  heading?: string;
  level: "info" | "success" | "warn" | "error";
  message: string;
};

export type LogRowColors = {
  info: string;
  success: string;
  warn: string;
  error: string;
  muted: string;
};

const LEVEL_GLYPH: Record<LogRowEntry["level"], string> = {
  info: "•",
  success: "✓",
  warn: "!",
  error: "✕",
};

export function LogRows({
  entries,
  colors,
  mono,
}: {
  entries: readonly LogRowEntry[];
  colors: LogRowColors;
  mono?: string;
}) {
  const seen = new Map<string, number>();
  return (
    <View>
      {entries.map((entry) => {
        const occurrence = seen.get(entry.id) ?? 0;
        seen.set(entry.id, occurrence + 1);
        const key = occurrence === 0 ? entry.id : `${entry.id}:${occurrence}`;
        return (
          <Fragment key={key}>
            {entry.heading ? (
              <Text
                style={{
                  fontSize: 12,
                  color: colors.muted,
                  paddingTop: 12,
                  paddingBottom: 4,
                }}
              >
                {entry.heading}
              </Text>
            ) : null}
            <View style={{ flexDirection: "row", gap: 8, paddingVertical: 4 }}>
              <Text
                style={{
                  minWidth: 64,
                  fontSize: 12,
                  color: colors.muted,
                  fontFamily: mono,
                }}
              >
                {entry.time}
              </Text>
              <Text
                style={{ width: 14, fontSize: 12, color: colors[entry.level] }}
              >
                {LEVEL_GLYPH[entry.level]}
              </Text>
              <View style={{ flex: 1 }}>
                <Text
                  style={{
                    fontSize: 14,
                    lineHeight: 19,
                    color: colors[entry.level],
                  }}
                >
                  {entry.message}
                </Text>
              </View>
            </View>
          </Fragment>
        );
      })}
    </View>
  );
}
