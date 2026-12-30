import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { WrappedMetric, WrappedStatsOutput } from "../shared/stats";
import { type BentoPalette, getProviderColor, orderProviders } from "./theme";

export function formatTokensCompact(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

export function formatMetricValue(val: number, metric: WrappedMetric): string {
  return metric === "tokens" ? formatTokensCompact(val) : val.toLocaleString();
}

export function StackedBarChart({
  buckets,
  metric,
  compact,
  palette,
}: {
  buckets: WrappedStatsOutput["buckets"];
  metric: WrappedMetric;
  compact: boolean;
  palette: BentoPalette;
}) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  if (buckets.length === 0) {
    return (
      <View style={{ height: compact ? 150 : 220, justifyContent: "center", alignItems: "center" }}>
        <Text style={{ color: palette.heroMuted, fontSize: 13 }}>—</Text>
      </View>
    );
  }

  const selectedBucket = selectedKey ? buckets.find((b) => b.key === selectedKey) ?? null : null;

  const formatBucketHint = (b: WrappedStatsOutput["buckets"][number]): string => {
    const counts = b[metric];
    const entries = orderProviders(counts);
    const total = entries.reduce((a, p) => a + (counts[p] ?? 0), 0);
    if (total <= 0) return `${b.label}: 0`;
    const parts = entries.map((p) => {
      const val = counts[p] ?? 0;
      const pct = Math.round((val / total) * 100);
      return `${p} ${formatMetricValue(val, metric)} (${pct}%)`;
    });
    return `${b.label} · ${parts.join(" · ")}`;
  };

  return (
    <View style={{ marginTop: "auto" }}>
      {selectedBucket ? (
        <Text
          numberOfLines={1}
          style={{ color: palette.heroMuted, fontSize: 11, fontWeight: "600", marginBottom: 8 }}
        >
          {formatBucketHint(selectedBucket)}
        </Text>
      ) : null}

      <View
        style={{
          flexDirection: "row",
          alignItems: "flex-end",
          gap: compact ? 6 : 8,
          height: compact ? 170 : 240,
        }}
      >
        {buckets.map((bucket) => {
          const counts = bucket[metric];
          const entries = orderProviders(counts);
          const total = entries.reduce((sum, p) => sum + (counts[p] ?? 0), 0);
          const isSelected = selectedKey === bucket.key;

          return (
            <Pressable
              key={bucket.key}
              accessibilityRole="button"
              accessibilityLabel={bucket.label}
              onPress={(e) => {
                e.stopPropagation();
                setSelectedKey((prev) => (prev === bucket.key ? null : bucket.key));
              }}
              style={{
                flex: 1,
                height: "100%",
                alignItems: "center",
                gap: 7,
                opacity: selectedKey && !isSelected ? 0.55 : 1,
              }}
            >
              <View style={{ flex: 1, width: "100%", flexDirection: "column-reverse", gap: 3 }}>
                {total > 0 ? (
                  entries.map((prov) => (
                    <View
                      key={prov}
                      style={{
                        flex: counts[prov] ?? 0,
                        minHeight: 4,
                        width: "100%",
                        borderRadius: compact ? 5 : 7,
                        backgroundColor: getProviderColor(prov),
                      }}
                    />
                  ))
                ) : (
                  <View
                    style={{
                      height: 4,
                      width: "100%",
                      borderRadius: 4,
                      backgroundColor: "rgba(255,255,255,0.12)",
                    }}
                  />
                )}
              </View>
              <Text
                numberOfLines={1}
                style={{
                  color: palette.heroMuted,
                  fontSize: compact ? 10 : 12,
                  fontWeight: isSelected ? "700" : "500",
                }}
              >
                {bucket.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function HourlyBarChart({
  hourly,
  busiestHour,
  compact,
  palette,
  onSelectHour,
}: {
  hourly: readonly number[];
  busiestHour: number;
  compact: boolean;
  palette: BentoPalette;
  onSelectHour?: (hour: number | null) => void;
}) {
  const [selectedHour, setSelectedHour] = useState<number | null>(null);
  const maxVal = Math.max(...hourly, 0.01);
  const chartHeight = compact ? 54 : 70;

  return (
    <View
      style={{
        flex: 1,
        maxWidth: compact ? 190 : 275,
        flexDirection: "row",
        alignItems: "flex-end",
        gap: compact ? 2.5 : 4,
        height: chartHeight,
      }}
    >
      {hourly.map((val, hour) => {
        const isEmpty = val <= 0;
        const isPeak = !isEmpty && hour === busiestHour;
        const barH = isEmpty ? 4 : Math.max(8, Math.round((val / maxVal) * chartHeight));
        const isSelected = selectedHour === hour;
        return (
          <Pressable
            key={hour}
            accessibilityRole="button"
            accessibilityLabel={`${hour}:00 ${val.toLocaleString()}`}
            onPress={(e) => {
              e.stopPropagation();
              const next = selectedHour === hour ? null : hour;
              setSelectedHour(next);
              onSelectHour?.(next);
            }}
            style={{
              flex: 1,
              height: chartHeight,
              justifyContent: "flex-end",
              alignItems: "center",
            }}
          >
            <View
              style={{
                width: "100%",
                height: barH,
                borderRadius: 999,
                backgroundColor: isPeak ? palette.hourBarPeakBg : palette.hourBarBg,
                opacity: isEmpty ? 0.35 : selectedHour !== null && !isSelected ? 0.55 : 1,
              }}
            />
          </Pressable>
        );
      })}
    </View>
  );
}

export function heatmapLayout(cells: WrappedStatsOutput["heatmap"]) {
  if (cells.length <= 7) return { rows: 1, offset: 0 };
  return { rows: 7, offset: (new Date(cells[0].date).getUTCDay() + 6) % 7 };
}

export function ActivityHeatmap({
  cells,
  compact,
  palette,
  onSelectCell,
}: {
  cells: WrappedStatsOutput["heatmap"];
  compact: boolean;
  palette: BentoPalette;
  onSelectCell?: (cell: WrappedStatsOutput["heatmap"][number] | null) => void;
}) {
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const maxVal = Math.max(...cells.map((c) => c.prompts), 0.01);

  const { rows, offset } = heatmapLayout(cells);
  const columns: WrappedStatsOutput["heatmap"][] = [];
  for (let i = -offset; i < cells.length; i += rows) {
    columns.push(cells.slice(Math.max(i, 0), i + rows));
  }

  const size = rows === 1 ? 22 : compact ? 11 : 12;
  const gap = compact ? 3.5 : 4;

  const levelColor = (val: number): string => {
    if (val <= 0) return palette.heatmapLevels[0];
    const r = val / maxVal;
    if (r > 0.75) return palette.heatmapLevels[4];
    if (r > 0.45) return palette.heatmapLevels[3];
    if (r > 0.2) return palette.heatmapLevels[2];
    return palette.heatmapLevels[1];
  };

  return (
    <View style={{ flexDirection: "row", gap }}>
      {columns.map((col, colIdx) => (
        <View key={colIdx} style={{ gap, paddingTop: colIdx === 0 ? offset * (size + gap) : 0 }}>
          {col.map((cell) => {
            const isSelected = selectedDate === cell.date;
            return (
              <Pressable
                key={cell.date}
                accessibilityRole="button"
                accessibilityLabel={`${cell.date} ${cell.prompts} prompts`}
                onPress={(e) => {
                  e.stopPropagation();
                  const next = isSelected ? null : cell;
                  setSelectedDate(next ? next.date : null);
                  onSelectCell?.(next);
                }}
                style={{
                  width: size,
                  height: size,
                  borderRadius: 3,
                  backgroundColor: levelColor(cell.prompts),
                  borderWidth: isSelected ? 1.5 : 0,
                  borderColor: palette.creamFg,
                }}
              />
            );
          })}
        </View>
      ))}
    </View>
  );
}
