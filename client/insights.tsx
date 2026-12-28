import { useTranslation } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type {
  BreakdownMode,
  WorkspaceToolTab,
  WrappedMetric,
  WrappedStatsOutput,
} from "../shared/stats";
import { formatTokensCompact } from "./charts";
import { type BentoPalette, getProviderBarColor } from "./theme";
import { messages } from "./translations";

export function DeepInsightsSection({
  data,
  metric,
  compact,
  palette,
  breakdownMode,
  onBreakdownModeChange,
  workspaceToolTab,
  onWorkspaceToolTabChange,
  onOpenAgent,
}: {
  data: WrappedStatsOutput;
  metric: WrappedMetric;
  compact: boolean;
  palette: BentoPalette;
  breakdownMode: BreakdownMode;
  onBreakdownModeChange: (mode: BreakdownMode) => void;
  workspaceToolTab: WorkspaceToolTab;
  onWorkspaceToolTabChange: (tab: WorkspaceToolTab) => void;
  onOpenAgent?: (agentId: string, serverId?: string) => void;
}) {
  const { t } = useTranslation(messages);
  const [selectedTrendDate, setSelectedTrendDate] = useState<string | null>(null);
  const [selectedWeekday, setSelectedWeekday] = useState<number | null>(null);

  const radius = compact ? 16 : 20;
  const pad = compact ? 16 : 22;

  // Token Panorama values
  const tk = data.tokens;
  const tokenSegs = [
    { key: "cacheRead", label: t("tokCacheRead"), val: tk.cacheRead, color: "#34D399" },
    { key: "input", label: t("tokInputNew"), val: tk.inputUncached, color: "#5B9BFF" },
    { key: "output", label: t("tokOutput"), val: tk.output, color: "#F08754" },
    { key: "reasoning", label: t("tokReasoning"), val: tk.reasoning, color: "#C084FC" },
  ];
  const tokenBarTotal = Math.max(
    tk.cacheRead + tk.inputUncached + tk.output + tk.reasoning,
    1,
  );

  // Daily trend values
  const maxTrendVal = Math.max(...data.dailyTrend.map((d) => d.tokens), 1);
  const selectedTrendEntry = selectedTrendDate
    ? data.dailyTrend.find((d) => d.date === selectedTrendDate) ?? null
    : null;

  // Weekday chart
  const wdLabels = [
    t("wdMon"),
    t("wdTue"),
    t("wdWed"),
    t("wdThu"),
    t("wdFri"),
    t("wdSat"),
    t("wdSun"),
  ];
  const wdVals = data.weekdays[metric];
  const maxWd = Math.max(...wdVals, 0.01);
  const avgDailyPrompts =
    data.activeDays > 0 ? (data.totalPrompts / data.activeDays).toFixed(1) : "0";

  // Model + Agent rows vs By Agent rows
  const sortedModels = [...data.modelsRank].sort((a, b) =>
    metric === "tokens"
      ? b.tokens - a.tokens || b.prompts - a.prompts
      : metric === "hours"
        ? b.hours - a.hours || b.prompts - a.prompts
        : b.prompts - a.prompts || b.tokens - a.tokens,
  );

  const sortedAgents = [...data.agentsRank].sort((a, b) =>
    metric === "tokens"
      ? b.tokens - a.tokens || b.prompts - a.prompts
      : metric === "hours"
        ? b.hours - a.hours || b.prompts - a.prompts
        : b.prompts - a.prompts || b.tokens - a.tokens,
  );

  const maxProj = Math.max(...data.topProjects.map((p) => p.prompts), 1);
  const maxTool = Math.max(...data.topTools.map((tl) => tl.calls), 1);

  const metricNameLabel =
    metric === "tokens"
      ? t("metricTokens")
      : metric === "hours"
        ? t("metricHours")
        : t("metricPrompts");

  const formatWeekdayVal = (val: number): string => {
    if (val <= 0) return "";
    if (metric === "tokens") return formatTokensCompact(val);
    if (metric === "hours") return `${val}h`;
    return String(val);
  };

  const tokenSourcesNote =
    tk.sources.length > 0
      ? `${t("secTokenLocalNote")} · ${tk.sources.join(" · ")}${
          tk.localOnlyInAllHosts ? ` (${t("secTokenAllHostsHint")})` : ""
        }`
      : t("secTokenLocalNote");

  return (
    <View style={{ gap: compact ? 12 : 14, marginTop: 4 }}>
      {/* SECTION 2: Token Usage & Daily Pulse */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 6,
          paddingHorizontal: 2,
        }}
      >
        <Text
          style={{
            color: palette.headerMuted,
            fontSize: 12,
            fontWeight: "800",
            letterSpacing: 0.6,
            textTransform: "uppercase",
          }}
        >
          {t("secTokenTitle")}
        </Text>
        <Text style={{ color: palette.headerMuted, fontSize: 11 }}>{tokenSourcesNote}</Text>
      </View>

      <View
        style={{
          backgroundColor: palette.tokenCardBg,
          borderRadius: radius,
          padding: pad,
          borderWidth: 1,
          borderColor: palette.insightBorder,
          flexDirection: compact ? "column" : "row",
          gap: compact ? 18 : 26,
          alignItems: compact ? "stretch" : "center",
        }}
      >
        {/* Left: Total Tokens + Cache Hit + 4-color bar */}
        <View style={{ flex: 1.05, gap: 10 }}>
          <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
            <Text
              style={{
                color: palette.tokenCardFg,
                fontSize: compact ? 36 : 44,
                fontWeight: "800",
                letterSpacing: -1.4,
              }}
            >
              {formatTokensCompact(tk.total)}
            </Text>
            {tk.total > 0 ? (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  paddingHorizontal: 10,
                  paddingVertical: 4,
                  borderRadius: 999,
                  backgroundColor: "rgba(52, 211, 153, 0.16)",
                }}
              >
                <Icon name="Zap" size={12} color="#34D399" />
                <Text style={{ color: "#34D399", fontSize: 12, fontWeight: "700" }}>
                  {`${tk.cacheHitPct}% ${t("cacheHitLabel")}`}
                </Text>
              </View>
            ) : null}
          </View>

          <Text style={{ color: palette.tokenCardMuted, fontSize: 12 }}>{t("tokenSub")}</Text>

          {/* 4-segment bar */}
          <View
            style={{
              height: 11,
              borderRadius: 999,
              flexDirection: "row",
              gap: 2,
              backgroundColor: "rgba(255,255,255,0.08)",
              overflow: "hidden",
            }}
          >
            {tk.total > 0
              ? tokenSegs
                  .filter((s) => s.val > 0)
                  .map((s) => (
                    <View
                      key={s.key}
                      style={{
                        flex: Math.max(s.val / tokenBarTotal, 0.015),
                        height: "100%",
                        borderRadius: 999,
                        backgroundColor: s.color,
                      }}
                    />
                  ))
              : null}
          </View>

          {/* 2x2 breakdown legend */}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
            {tokenSegs.map((s) => (
              <View
                key={s.key}
                style={{
                  width: "47%",
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 6,
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 }}>
                  <View
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 3,
                      backgroundColor: s.color,
                    }}
                  />
                  <Text
                    numberOfLines={1}
                    style={{ color: palette.tokenCardMuted, fontSize: 11.5, flexShrink: 1 }}
                  >
                    {s.label}
                  </Text>
                </View>
                <Text style={{ color: palette.tokenCardFg, fontSize: 12, fontWeight: "700" }}>
                  {formatTokensCompact(s.val)}
                </Text>
              </View>
            ))}
          </View>
        </View>

        {/* Right: 14-day Token Pulse */}
        <View style={{ flex: 1.1, gap: 10 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={{ color: palette.tokenCardFg, fontSize: 13, fontWeight: "700" }}>
              {t("trendTitle")}
            </Text>
            <Text numberOfLines={1} style={{ color: palette.tokenCardMuted, fontSize: 11 }}>
              {selectedTrendEntry
                ? `${selectedTrendEntry.date} · ${formatTokensCompact(selectedTrendEntry.tokens)} · ${selectedTrendEntry.prompts}p`
                : t("trendSub")}
            </Text>
          </View>

          <View
            style={{
              flexDirection: "row",
              alignItems: "flex-end",
              gap: compact ? 4 : 6,
              height: compact ? 96 : 114,
            }}
          >
            {data.dailyTrend.map((d) => {
              const empty = d.tokens <= 0;
              const isPeak = !empty && d.tokens === maxTrendVal;
              const isSelected = selectedTrendDate === d.date;
              const barH = empty
                ? 4
                : Math.max(10, Math.round((d.tokens / maxTrendVal) * (compact ? 74 : 90)));
              return (
                <Pressable
                  key={d.date}
                  accessibilityRole="button"
                  onPress={() =>
                    setSelectedTrendDate((prev) => (prev === d.date ? null : d.date))
                  }
                  style={{
                    flex: 1,
                    height: "100%",
                    justifyContent: "flex-end",
                    alignItems: "center",
                    gap: 5,
                    opacity: selectedTrendDate && !isSelected ? 0.5 : 1,
                  }}
                >
                  <View
                    style={{
                      width: "100%",
                      height: barH,
                      borderRadius: 5,
                      backgroundColor: empty
                        ? "rgba(255,255,255,0.12)"
                        : isPeak
                          ? "#D9FA45"
                          : "#5B9BFF",
                    }}
                  />
                  <Text
                    numberOfLines={1}
                    style={{
                      color: palette.tokenCardMuted,
                      fontSize: compact ? 8.5 : 10,
                      fontWeight: isSelected || isPeak ? "700" : "500",
                    }}
                  >
                    {d.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>

      {/* SECTION 3: Deep Insights 2x2 */}
      <Text
        style={{
          color: palette.headerMuted,
          fontSize: 12,
          fontWeight: "800",
          letterSpacing: 0.6,
          textTransform: "uppercase",
          paddingHorizontal: 2,
          marginTop: 4,
        }}
      >
        {t("secDeepTitle")}
      </Text>

      {/* Row 1: Models & Agents + Coding Rhythm */}
      <View style={{ flexDirection: compact ? "column" : "row", gap: compact ? 10 : 12 }}>
        {/* Card A: Models & Agents Breakdown */}
        <View
          style={{
            flex: compact ? undefined : 1.18,
            backgroundColor: palette.insightBg,
            borderRadius: radius,
            padding: pad,
            borderWidth: 1,
            borderColor: palette.insightBorder,
            gap: 14,
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 8,
            }}
          >
            <Text style={{ color: palette.insightFg, fontSize: 15, fontWeight: "800" }}>
              {t("modelsAgentsCard")}
            </Text>

            {/* Model+Agent vs By Agent segmented toggle */}
            <View
              style={{
                flexDirection: "row",
                padding: 2,
                borderRadius: 8,
                backgroundColor: palette.pillGroupBg,
                gap: 2,
              }}
            >
              {(["model_agent", "agent"] as const).map((mode) => {
                const active = breakdownMode === mode;
                return (
                  <Pressable
                    key={mode}
                    accessibilityRole="button"
                    onPress={() => onBreakdownModeChange(mode)}
                    style={{
                      paddingHorizontal: 9,
                      paddingVertical: 4,
                      borderRadius: 6,
                      backgroundColor: active ? palette.pillActiveBg : "transparent",
                    }}
                  >
                    <Text
                      style={{
                        color: active ? palette.pillActiveFg : palette.pillInactiveFg,
                        fontSize: 11,
                        fontWeight: "600",
                      }}
                    >
                      {mode === "model_agent" ? t("tabModelAgent") : t("tabByAgent")}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {breakdownMode === "model_agent" ? (
            sortedModels.length === 0 ? (
              <Text style={{ color: palette.insightMuted, fontSize: 13 }}>{t("noData")}</Text>
            ) : (
              <View style={{ gap: 12 }}>
                {sortedModels.slice(0, 7).map((row) => {
                  const pct =
                    metric === "tokens"
                      ? row.pctTokens
                      : metric === "hours"
                        ? row.pctHours
                        : row.pctPrompts;
                  const barColor = getProviderBarColor(row.providerFamily);
                  const secondaryParts: string[] = [];
                  if (row.prompts > 0) secondaryParts.push(`${row.prompts}p`);
                  if (row.hours > 0) secondaryParts.push(`${row.hours}h`);
                  if (row.sessions > 0) secondaryParts.push(`${row.sessions} ${t("sessionsUnit")}`);

                  return (
                    <View key={row.key} style={{ gap: 5 }}>
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                          flexWrap: "wrap",
                        }}
                      >
                        <View
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 6,
                            flexShrink: 1,
                            flexWrap: "wrap",
                          }}
                        >
                          <View
                            style={{
                              width: 8,
                              height: 8,
                              borderRadius: 3,
                              backgroundColor: barColor,
                            }}
                          />
                          <View
                            style={{
                              paddingHorizontal: 6,
                              paddingVertical: 2,
                              borderRadius: 5,
                              backgroundColor: palette.insightSubBg,
                            }}
                          >
                            <Text
                              style={{
                                color: palette.insightMuted,
                                fontSize: 10.5,
                                fontWeight: "700",
                              }}
                            >
                              {row.agentLabel}
                            </Text>
                          </View>
                          <Text
                            numberOfLines={1}
                            style={{ color: palette.insightFg, fontSize: 13, fontWeight: "700" }}
                          >
                            {row.name}
                          </Text>
                          <Text style={{ color: palette.insightMuted, fontSize: 11 }}>
                            {`${row.days}d`}
                          </Text>
                        </View>

                        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                          {row.cacheHitPct > 0 ? (
                            <View
                              style={{
                                paddingHorizontal: 7,
                                paddingVertical: 2,
                                borderRadius: 999,
                                backgroundColor: palette.cacheBadgeBg,
                              }}
                            >
                              <Text
                                style={{
                                  color: palette.cacheBadgeFg,
                                  fontSize: 10.5,
                                  fontWeight: "700",
                                }}
                              >
                                {`${row.cacheHitPct}% hit`}
                              </Text>
                            </View>
                          ) : null}
                          {row.tokens > 0 ? (
                            <Text style={{ color: palette.insightFg, fontSize: 12.5, fontWeight: "800" }}>
                              {formatTokensCompact(row.tokens)}
                            </Text>
                          ) : null}
                          {secondaryParts.length > 0 ? (
                            <Text style={{ color: palette.insightMuted, fontSize: 11.5 }}>
                              {secondaryParts.join(" · ")}
                            </Text>
                          ) : null}
                        </View>
                      </View>

                      <View
                        style={{
                          height: 7,
                          borderRadius: 999,
                          backgroundColor: palette.insightSubBg,
                          overflow: "hidden",
                        }}
                      >
                        <View
                          style={{
                            height: "100%",
                            width: `${Math.max(2, Math.min(100, pct))}%`,
                            borderRadius: 999,
                            backgroundColor: barColor,
                          }}
                        />
                      </View>
                    </View>
                  );
                })}
              </View>
            )
          ) : sortedAgents.length === 0 ? (
            <Text style={{ color: palette.insightMuted, fontSize: 13 }}>{t("noData")}</Text>
          ) : (
            <View style={{ gap: 12 }}>
              {sortedAgents.map((row) => {
                const pct =
                  metric === "tokens"
                    ? row.pctTokens
                    : metric === "hours"
                      ? row.pctHours
                      : row.pctPrompts;
                const barColor = getProviderBarColor(row.providerFamily);
                const secondaryParts: string[] = [];
                if (row.prompts > 0) secondaryParts.push(`${row.prompts}p`);
                if (row.hours > 0) secondaryParts.push(`${row.hours}h`);
                if (row.sessions > 0) secondaryParts.push(`${row.sessions} ${t("sessionsUnit")}`);

                return (
                  <View key={row.agentLabel} style={{ gap: 5 }}>
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        flexWrap: "wrap",
                      }}
                    >
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
                        <View
                          style={{
                            width: 9,
                            height: 9,
                            borderRadius: 3,
                            backgroundColor: barColor,
                          }}
                        />
                        <Text style={{ color: palette.insightFg, fontSize: 13.5, fontWeight: "700" }}>
                          {row.agentLabel}
                        </Text>
                        <Text style={{ color: palette.insightMuted, fontSize: 11 }}>
                          {`${row.days}d`}
                        </Text>
                      </View>

                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                        {row.cacheHitPct > 0 ? (
                          <View
                            style={{
                              paddingHorizontal: 7,
                              paddingVertical: 2,
                              borderRadius: 999,
                              backgroundColor: palette.cacheBadgeBg,
                            }}
                          >
                            <Text
                              style={{
                                color: palette.cacheBadgeFg,
                                fontSize: 10.5,
                                fontWeight: "700",
                              }}
                            >
                              {`${row.cacheHitPct}% hit`}
                            </Text>
                          </View>
                        ) : null}
                        {row.tokens > 0 ? (
                          <Text style={{ color: palette.insightFg, fontSize: 12.5, fontWeight: "800" }}>
                            {formatTokensCompact(row.tokens)}
                          </Text>
                        ) : null}
                        {secondaryParts.length > 0 ? (
                          <Text style={{ color: palette.insightMuted, fontSize: 11.5 }}>
                            {secondaryParts.join(" · ")}
                          </Text>
                        ) : null}
                      </View>
                    </View>

                    <View
                      style={{
                        height: 7,
                        borderRadius: 999,
                        backgroundColor: palette.insightSubBg,
                        overflow: "hidden",
                      }}
                    >
                      <View
                        style={{
                          height: "100%",
                          width: `${Math.max(2, Math.min(100, pct))}%`,
                          borderRadius: 999,
                          backgroundColor: barColor,
                        }}
                      />
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </View>

        {/* Card B: Usage Habits & Weekday Distribution */}
        <View
          style={{
            flex: compact ? undefined : 0.82,
            backgroundColor: palette.insightBg,
            borderRadius: radius,
            padding: pad,
            borderWidth: 1,
            borderColor: palette.insightBorder,
            justifyContent: "space-between",
            gap: 14,
          }}
        >
          <View
            style={{
              flexDirection: "row",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 6,
            }}
          >
            <Text style={{ color: palette.insightFg, fontSize: 15, fontWeight: "800" }}>
              {t("rhythmCard")}
            </Text>
            <Text style={{ color: palette.insightMuted, fontSize: 11.5, fontWeight: "600" }}>
              {selectedWeekday !== null
                ? `${wdLabels[selectedWeekday]} · ${
                    metric === "tokens"
                      ? `${formatTokensCompact(wdVals[selectedWeekday] ?? 0)} tokens`
                      : metric === "hours"
                        ? `${wdVals[selectedWeekday] ?? 0}h`
                        : `${wdVals[selectedWeekday] ?? 0} ${t("promptsUnitShort")}`
                  }`
                : `${t("rhythmSubPrefix")} · ${metricNameLabel}`}
            </Text>
          </View>

          <View style={{ flexDirection: "row", gap: 8 }}>
            <View
              style={{
                flex: 1,
                backgroundColor: palette.insightSubBg,
                borderRadius: 12,
                padding: 10,
              }}
            >
              <Text style={{ color: palette.insightFg, fontSize: 21, fontWeight: "800" }}>
                {`${data.currentStreak} ${t("dayUnitShort")}`.trim()}
              </Text>
              <Text style={{ color: palette.insightMuted, fontSize: 11, marginTop: 3 }}>
                {t("streakCurrent")}
              </Text>
            </View>
            <View
              style={{
                flex: 1,
                backgroundColor: palette.insightSubBg,
                borderRadius: 12,
                padding: 10,
              }}
            >
              <Text style={{ color: palette.insightFg, fontSize: 21, fontWeight: "800" }}>
                {`${data.longestStreak} ${t("dayUnitShort")}`.trim()}
              </Text>
              <Text style={{ color: palette.insightMuted, fontSize: 11, marginTop: 3 }}>
                {t("streakBest")}
              </Text>
            </View>
            <View
              style={{
                flex: 1,
                backgroundColor: palette.insightSubBg,
                borderRadius: 12,
                padding: 10,
              }}
            >
              <Text style={{ color: palette.insightFg, fontSize: 21, fontWeight: "800" }}>
                {t("timesUnitShort") ? `${avgDailyPrompts} ${t("timesUnitShort")}` : avgDailyPrompts}
              </Text>
              <Text style={{ color: palette.insightMuted, fontSize: 11, marginTop: 3 }}>
                {t("avgActiveDay")}
              </Text>
            </View>
          </View>

          <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8, height: 118 }}>
            {wdVals.map((val, idx) => {
              const isPeak = val > 0 && val === maxWd;
              const barH = val > 0 ? Math.max(10, Math.round((val / maxWd) * 70)) : 5;
              const isSelected = selectedWeekday === idx;
              const topLabel = formatWeekdayVal(val);
              return (
                <Pressable
                  key={idx}
                  accessibilityRole="button"
                  onPress={() => setSelectedWeekday((prev) => (prev === idx ? null : idx))}
                  style={{
                    flex: 1,
                    height: "100%",
                    justifyContent: "flex-end",
                    alignItems: "center",
                    gap: 4,
                    opacity: selectedWeekday !== null && !isSelected ? 0.55 : 1,
                  }}
                >
                  <Text
                    numberOfLines={1}
                    style={{
                      color: isPeak ? "#EC8034" : palette.insightMuted,
                      fontSize: 9.5,
                      fontWeight: isPeak ? "700" : "500",
                    }}
                  >
                    {topLabel}
                  </Text>
                  <View
                    style={{
                      width: "100%",
                      height: barH,
                      borderRadius: 7,
                      backgroundColor: isPeak ? "#EC8034" : "#1446D2",
                      opacity: val > 0 ? 1 : 0.18,
                    }}
                  />
                  <Text style={{ color: palette.insightMuted, fontSize: 11, fontWeight: "600" }}>
                    {wdLabels[idx]}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>

      {/* Row 2: Top 5 Threads + Top Workspaces / Extension Tools */}
      <View style={{ flexDirection: compact ? "column" : "row", gap: compact ? 10 : 12 }}>
        {/* Card C: Top Threads */}
        <View
          style={{
            flex: compact ? undefined : 1.05,
            backgroundColor: palette.insightBg,
            borderRadius: radius,
            padding: pad,
            borderWidth: 1,
            borderColor: palette.insightBorder,
            gap: 10,
          }}
        >
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={{ color: palette.insightFg, fontSize: 15, fontWeight: "800" }}>
              {t("topThreadsCard")}
            </Text>
            <Text style={{ color: palette.insightMuted, fontSize: 11 }}>{t("topThreadsSub")}</Text>
          </View>

          {data.topThreads.length === 0 ? (
            <Text style={{ color: palette.insightMuted, fontSize: 13 }}>{t("noData")}</Text>
          ) : (
            <View style={{ gap: 4 }}>
              {data.topThreads.map((th, idx) => (
                <Pressable
                  key={`${th.serverId ?? "local"}:${th.agentId}`}
                  accessibilityRole="button"
                  disabled={!onOpenAgent}
                  onPress={() => onOpenAgent?.(th.agentId, th.serverId ?? undefined)}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                    paddingVertical: 8,
                    paddingHorizontal: 8,
                    borderRadius: 10,
                    backgroundColor: idx === 0 ? palette.insightSubBg : "transparent",
                  }}
                >
                  <View
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: 7,
                      backgroundColor: "rgba(91, 155, 255, 0.16)",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ color: "#3B82F6", fontSize: 11, fontWeight: "800" }}>
                      {`#${idx + 1}`}
                    </Text>
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text
                      numberOfLines={1}
                      style={{ color: palette.insightFg, fontSize: 13, fontWeight: "600" }}
                    >
                      {th.title}
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={{ color: palette.insightMuted, fontSize: 11, marginTop: 1 }}
                    >
                      {`${th.agentLabel} · ${th.model}${
                        data.includedHostLabels.length > 1 ? ` · ${th.hostLabel}` : ""
                      }`}
                    </Text>
                  </View>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                    <Text style={{ color: palette.insightFg, fontSize: 12.5, fontWeight: "700" }}>
                      {`${th.prompts} ${t("promptsUnitShort")}`}
                    </Text>
                    {onOpenAgent ? (
                      <Icon name="ArrowUpRight" size={13} color={palette.insightMuted} />
                    ) : null}
                  </View>
                </Pressable>
              ))}
            </View>
          )}
        </View>

        {/* Card D: Top Workspaces OR Extension/MCP Tools (cleanly separated tabs) */}
        <View
          style={{
            flex: compact ? undefined : 0.95,
            backgroundColor: palette.insightBg,
            borderRadius: radius,
            padding: pad,
            borderWidth: 1,
            borderColor: palette.insightBorder,
            gap: 12,
          }}
        >
          <View
            style={{
              flexDirection: "row",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 8,
            }}
          >
            <View style={{ gap: 2 }}>
              <Text style={{ color: palette.insightFg, fontSize: 15, fontWeight: "800" }}>
                {workspaceToolTab === "workspaces" ? t("workspacesCard") : t("toolsCard")}
              </Text>
              <Text style={{ color: palette.insightMuted, fontSize: 11 }}>
                {workspaceToolTab === "workspaces"
                  ? `${data.topProjects.length} ${t("workspacesCountUnit")}`
                  : `${data.totalToolCalls.toLocaleString()} ${t("toolCallsUnit")}`}
              </Text>
            </View>

            <View
              style={{
                flexDirection: "row",
                padding: 2,
                borderRadius: 8,
                backgroundColor: palette.pillGroupBg,
                gap: 2,
              }}
            >
              {(["workspaces", "tools"] as const).map((tab) => {
                const active = workspaceToolTab === tab;
                return (
                  <Pressable
                    key={tab}
                    accessibilityRole="button"
                    onPress={() => onWorkspaceToolTabChange(tab)}
                    style={{
                      paddingHorizontal: 9,
                      paddingVertical: 4,
                      borderRadius: 6,
                      backgroundColor: active ? palette.pillActiveBg : "transparent",
                    }}
                  >
                    <Text
                      style={{
                        color: active ? palette.pillActiveFg : palette.pillInactiveFg,
                        fontSize: 11,
                        fontWeight: "600",
                      }}
                    >
                      {tab === "workspaces" ? t("tabWorkspaces") : t("tabTools")}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {workspaceToolTab === "workspaces" ? (
            data.topProjects.length === 0 ? (
              <Text style={{ color: palette.insightMuted, fontSize: 13 }}>{t("noData")}</Text>
            ) : (
              <View style={{ gap: 10 }}>
                {data.topProjects.slice(0, 5).map((proj) => (
                  <View key={proj.name} style={{ gap: 4 }}>
                    <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                      <Text
                        numberOfLines={1}
                        style={{ color: palette.insightFg, fontSize: 13, fontWeight: "600", flex: 1 }}
                      >
                        {proj.name}
                      </Text>
                      <Text style={{ color: palette.insightMuted, fontSize: 12, fontWeight: "600" }}>
                        {`${proj.prompts.toLocaleString()} ${t("promptsUnitShort")}`}
                      </Text>
                    </View>
                    <View
                      style={{
                        height: 6,
                        borderRadius: 999,
                        backgroundColor: palette.insightSubBg,
                        overflow: "hidden",
                      }}
                    >
                      <View
                        style={{
                          height: "100%",
                          width: `${Math.max(4, Math.round((proj.prompts / maxProj) * 100))}%`,
                          borderRadius: 999,
                          backgroundColor: "#F08754",
                        }}
                      />
                    </View>
                  </View>
                ))}
              </View>
            )
          ) : data.topTools.length === 0 ? (
            <Text style={{ color: palette.insightMuted, fontSize: 12.5, lineHeight: 19 }}>
              {t("noCustomToolsHint")}
            </Text>
          ) : (
            <View style={{ gap: 10 }}>
              {data.topTools.slice(0, 6).map((tl) => {
                const dotIdx = tl.name.indexOf(".");
                const ns = dotIdx > 0 ? tl.name.slice(0, dotIdx) : null;
                const shortName = dotIdx > 0 ? tl.name.slice(dotIdx + 1) : tl.name;
                return (
                  <View key={tl.name} style={{ gap: 4 }}>
                    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
                        {ns ? (
                          <View
                            style={{
                              paddingHorizontal: 6,
                              paddingVertical: 1.5,
                              borderRadius: 5,
                              backgroundColor: palette.insightSubBg,
                            }}
                          >
                            <Text style={{ color: palette.insightMuted, fontSize: 10.5, fontWeight: "700" }}>
                              {ns}
                            </Text>
                          </View>
                        ) : null}
                        <Text
                          numberOfLines={1}
                          style={{ color: palette.insightFg, fontSize: 12.5, fontWeight: "600", flexShrink: 1 }}
                        >
                          {shortName}
                        </Text>
                      </View>
                      <Text style={{ color: palette.insightMuted, fontSize: 12, fontWeight: "700" }}>
                        {t("timesUnitShort")
                          ? `${tl.calls.toLocaleString()} ${t("timesUnitShort")}`
                          : tl.calls.toLocaleString()}
                      </Text>
                    </View>
                    <View
                      style={{
                        height: 6,
                        borderRadius: 999,
                        backgroundColor: palette.insightSubBg,
                        overflow: "hidden",
                      }}
                    >
                      <View
                        style={{
                          height: "100%",
                          width: `${Math.max(4, Math.round((tl.calls / maxTool) * 100))}%`,
                          borderRadius: 999,
                          backgroundColor: "#5B9BFF",
                        }}
                      />
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </View>
      </View>
    </View>
  );
}
