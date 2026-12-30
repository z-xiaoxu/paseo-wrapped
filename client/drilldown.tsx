import { type PluginHostProps, useTranslation } from "@getpaseo/plugin/client";
import { Modal } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import type { WrappedMetric, WrappedStatsOutput } from "../shared/stats";
import { formatTokensCompact } from "./charts";
import { getProviderBarColor } from "./theme";
import { messages } from "./translations";

export type DrilldownKind =
  | "model"
  | "concurrent"
  | "hours"
  | "busiest"
  | "prompts"
  | "thread"
  | "days"
  | null;

function KvRow({
  label,
  value,
  theme,
  last = false,
}: {
  label: string;
  value: string;
  theme: PluginHostProps["theme"];
  last?: boolean;
}) {
  return (
    <View
      style={{
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
        paddingVertical: 10,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: theme.colors.border,
        gap: 12,
      }}
    >
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>{label}</Text>
      <Text
        numberOfLines={2}
        style={{
          color: theme.colors.foreground,
          fontSize: 13,
          fontWeight: "600",
          flexShrink: 1,
          textAlign: "right",
        }}
      >
        {value}
      </Text>
    </View>
  );
}

export function formatHourLabel(hour: number, locale: string): string {
  if (locale.toLowerCase().startsWith("zh")) {
    return `${hour}:00`;
  }
  if (hour === 0) return "12 AM";
  if (hour < 12) return `${hour} AM`;
  if (hour === 12) return "12 PM";
  return `${hour - 12} PM`;
}

export function DrilldownModal({
  kind,
  data,
  heroMetric,
  theme,
  onClose,
  onOpenAgent,
}: {
  kind: DrilldownKind;
  data: WrappedStatsOutput;
  heroMetric: WrappedMetric;
  theme: PluginHostProps["theme"];
  onClose: () => void;
  onOpenAgent?: (agentId: string, serverId?: string) => void;
}) {
  const { t, locale } = useTranslation(messages);

  const titleMap: Record<Exclude<DrilldownKind, null>, string> = {
    model: t("modalModelTitle"),
    concurrent: t("modalConcurrentTitle"),
    hours: t("modalHoursTitle"),
    busiest: t("modalBusiestTitle"),
    prompts: t("modalPromptsTitle"),
    thread: t("modalThreadTitle"),
    days: t("modalDaysTitle"),
  };

  const title = kind ? titleMap[kind] : "";

  const renderBody = () => {
    if (!kind) return null;

    if (kind === "model") {
      if (data.modelsRank.length === 0) {
        return <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>{t("noData")}</Text>;
      }
      const sorted = [...data.modelsRank].sort((a, b) =>
        heroMetric === "tokens"
          ? b.tokens - a.tokens || b.prompts - a.prompts
          : b.prompts - a.prompts || b.tokens - a.tokens,
      );
      return (
        <View style={{ gap: 12 }}>
          {sorted.slice(0, 10).map((m) => {
            const pct = heroMetric === "tokens" ? m.pctTokens : m.pctPrompts;
            const summary =
              heroMetric === "tokens" && m.tokens > 0
                ? `${formatTokensCompact(m.tokens)} (${pct}%)`
                : `${m.prompts.toLocaleString()} ${t("promptsUnitShort")} (${m.pctPrompts}%)`;
            return (
              <View key={m.key} style={{ gap: 5 }}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                  <Text
                    numberOfLines={1}
                    style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600", flex: 1 }}
                  >
                    {`${m.agentLabel} · ${m.name}`}
                    <Text style={{ color: theme.colors.foregroundMuted, fontWeight: "400" }}>
                      {` · ${m.days}${t("dayUnitShort")}`}
                    </Text>
                  </Text>
                  <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "500" }}>
                    {summary}
                  </Text>
                </View>
                <View
                  style={{
                    height: 7,
                    borderRadius: 999,
                    backgroundColor: theme.colors.surface2,
                    overflow: "hidden",
                  }}
                >
                  <View
                    style={{
                      height: "100%",
                      width: `${Math.max(2, Math.min(100, pct))}%`,
                      borderRadius: 999,
                      backgroundColor: getProviderBarColor(m.providerFamily),
                    }}
                  />
                </View>
              </View>
            );
          })}
        </View>
      );
    }

    if (kind === "concurrent") {
      const hostValue =
        data.scope === "all" && data.includedHostLabels.length > 1
          ? data.includedHostLabels.join(", ")
          : data.hostLabel;
      return (
        <View>
          <KvRow label={t("kvPeakConcurrent")} value={`${data.peakConcurrent.count}`} theme={theme} />
          <KvRow label={t("kvOccurredAt")} value={data.peakConcurrent.at ?? "—"} theme={theme} />
          <KvRow label={t("kvHost")} value={hostValue} theme={theme} last />
        </View>
      );
    }

    if (kind === "hours") {
      return (
        <View>
          <KvRow label={t("kvPeakDayHours")} value={`${data.peakDayHours.hours}h`} theme={theme} />
          <KvRow label={t("kvPeakDayDate")} value={data.peakDayHours.date ?? "—"} theme={theme} />
          <KvRow label={t("kvTotalHours")} value={`${data.totalHours}h`} theme={theme} last />
        </View>
      );
    }

    if (kind === "busiest") {
      const bh = data.busiestHour;
      return (
        <View>
          <KvRow
            label={t("kvPeakHour")}
            value={data.totalPrompts > 0 ? formatHourLabel(bh, locale) : "—"}
            theme={theme}
          />
          <KvRow
            label={t("kvPeakHourVal")}
            value={`${(data.hourlyPrompts[bh] ?? 0).toLocaleString()} ${t("promptsUnitShort")}`}
            theme={theme}
            last
          />
        </View>
      );
    }

    if (kind === "prompts") {
      const avg = data.activeDays > 0 ? (data.totalPrompts / data.activeDays).toFixed(1) : "0";
      return (
        <View>
          <KvRow
            label={t("kvTotalPromptsAgents")}
            value={`${data.totalPrompts.toLocaleString()} · ${data.totalAgents}`}
            theme={theme}
          />
          <KvRow
            label={t("kvDailyAvgTools")}
            value={`${avg}/d · ${data.totalToolCalls.toLocaleString()}`}
            theme={theme}
            last
          />
        </View>
      );
    }

    if (kind === "thread") {
      const lt = data.longestThread;
      const modelAgent = [lt.agentLabel, lt.model].filter(Boolean).join(" · ") || "—";
      return (
        <View style={{ gap: 14 }}>
          <View>
            <KvRow label={t("kvThreadTurns")} value={lt.prompts.toLocaleString()} theme={theme} />
            <KvRow label={t("kvThreadTitle")} value={lt.title ?? "—"} theme={theme} />
            <KvRow label={t("kvThreadModel")} value={modelAgent} theme={theme} />
            <KvRow label={t("kvHost")} value={lt.hostLabel ?? data.hostLabel} theme={theme} last />
          </View>
          {lt.agentId && onOpenAgent ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                onClose();
                onOpenAgent(lt.agentId as string, lt.serverId ?? undefined);
              }}
              style={{
                backgroundColor: "#5B9BFF",
                borderRadius: 10,
                paddingVertical: 11,
                alignItems: "center",
              }}
            >
              <Text style={{ color: "#0B1120", fontSize: 13, fontWeight: "700" }}>
                {t("openThreadBtn")}
              </Text>
            </Pressable>
          ) : null}
        </View>
      );
    }

    const firstDay = data.heatmap[0]?.date;
    const lastDay = data.heatmap.at(-1)?.date;
    const span = firstDay === lastDay ? firstDay : `${firstDay} – ${lastDay}`;
    return (
      <View>
        <KvRow label={t("kvActiveDays")} value={`${data.activeDays}`} theme={theme} />
        <KvRow label={t("kvTotalHours")} value={`${data.totalHours}h`} theme={theme} />
        <KvRow label={t("kvHeatmapSpan")} value={span ?? "—"} theme={theme} last />
      </View>
    );
  };

  return (
    <Modal title={title} open={kind !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <Modal.Content>{renderBody()}</Modal.Content>
    </Modal>
  );
}
