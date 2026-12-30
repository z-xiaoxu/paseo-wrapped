import { useTranslation } from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type {
  BreakdownMode,
  TokenTrendGranularity,
  WrappedMetric,
  WrappedStatsOutput,
} from "../shared/stats";
import { formatTokensCompact } from "./charts";
import { type BentoPalette, getProviderBarColor } from "./theme";
import { messages } from "./translations";

const PAGE_SIZE = 5;
const BAR_PAGE_SIZE = 7;

function ProgressBar({
  pct,
  color,
  trackColor,
  height = 6,
}: {
  pct: number;
  color: string;
  trackColor: string;
  height?: number;
}) {
  return (
    <View
      style={{
        height,
        borderRadius: 999,
        backgroundColor: trackColor,
        overflow: "hidden",
      }}
    >
      <View
        style={{
          height: "100%",
          width: `${Math.max(4, Math.min(100, Math.round(pct)))}%`,
          borderRadius: 999,
          backgroundColor: color,
        }}
      />
    </View>
  );
}

function InsightCard({
  title,
  subtitle,
  right,
  flex,
  radius,
  pad,
  gap = 12,
  palette,
  children,
}: {
  title: string;
  subtitle: string;
  right?: ReactNode;
  flex?: number;
  radius: number;
  pad: number;
  gap?: number;
  palette: BentoPalette;
  children: ReactNode;
}) {
  return (
    <View
      style={{
        flex,
        backgroundColor: palette.insightBg,
        borderRadius: radius,
        padding: pad,
        borderWidth: 1,
        borderColor: palette.insightBorder,
        gap,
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
            {title}
          </Text>
          <Text style={{ color: palette.insightMuted, fontSize: 11 }}>{subtitle}</Text>
        </View>
        {right ?? null}
      </View>
      {children}
    </View>
  );
}

function PaginationBar({
  page,
  totalItems,
  pageSize = PAGE_SIZE,
  palette,
  itemsUnit,
  onChange,
}: {
  page: number;
  totalItems: number;
  pageSize?: number;
  palette: BentoPalette;
  itemsUnit: string;
  onChange: (nextPage: number) => void;
}) {
  const totalPages = Math.ceil(totalItems / pageSize);
  if (totalPages <= 1) return null;

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingTop: 10,
        marginTop: "auto",
        borderTopWidth: 1,
        borderTopColor: palette.insightBorder,
      }}
    >
      <Text style={{ color: palette.insightMuted, fontSize: 11.5 }}>
        {`${page + 1} / ${totalPages} · ${totalItems} ${itemsUnit}`}
      </Text>
      <View style={{ flexDirection: "row", gap: 6 }}>
        <Pressable
          accessibilityRole="button"
          disabled={page <= 0}
          onPress={() => onChange(Math.max(0, page - 1))}
          style={{
            paddingHorizontal: 9,
            paddingVertical: 4,
            borderRadius: 7,
            backgroundColor: palette.insightSubBg,
            opacity: page <= 0 ? 0.35 : 1,
          }}
        >
          <Icon name="ChevronLeft" size={14} color={palette.insightFg} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={page >= totalPages - 1}
          onPress={() => onChange(Math.min(totalPages - 1, page + 1))}
          style={{
            paddingHorizontal: 9,
            paddingVertical: 4,
            borderRadius: 7,
            backgroundColor: palette.insightSubBg,
            opacity: page >= totalPages - 1 ? 0.35 : 1,
          }}
        >
          <Icon name="ChevronRight" size={14} color={palette.insightFg} />
        </Pressable>
      </View>
    </View>
  );
}

interface RankRowDisplay {
  key: string;
  badge?: string;
  title: string;
  days: number;
  providerFamily: string;
  tokens: number;
  cacheHitPct: number;
  prompts: number;
  hours: number;
  sessions: number;
  pctTokens: number;
  pctPrompts: number;
}

const INITIAL_PAGES = { models: 0, threads: 0, workspaces: 0, skills: 0, tools: 0 };

export function DeepInsightsSection({
  data,
  heroMetric,
  compact,
  palette,
  breakdownMode,
  onBreakdownModeChange,
  tokenTrendGranularity,
  onTokenTrendGranularityChange,
  onOpenAgent,
}: {
  data: WrappedStatsOutput;
  heroMetric: WrappedMetric;
  compact: boolean;
  palette: BentoPalette;
  breakdownMode: BreakdownMode;
  onBreakdownModeChange: (mode: BreakdownMode) => void;
  tokenTrendGranularity: TokenTrendGranularity;
  onTokenTrendGranularityChange: (g: TokenTrendGranularity) => void;
  onOpenAgent?: (agentId: string, serverId?: string) => void;
}) {
  const { t } = useTranslation(messages);
  const [selectedTrendDate, setSelectedTrendDate] = useState<string | null>(null);
  const trendScroll = useRef<React.ElementRef<typeof ScrollView>>(null);
  const [pages, setPages] = useState(INITIAL_PAGES);

  const setPage = (key: keyof typeof INITIAL_PAGES, next: number) =>
    setPages((prev) => ({ ...prev, [key]: next }));

  useEffect(() => {
    setPages(INITIAL_PAGES);
  }, [data.hostLabel, data.scope, data.activeMonth, data.totalPrompts]);

  useEffect(() => {
    setPages((prev) => ({ ...prev, models: 0 }));
  }, [breakdownMode]);

  useEffect(() => {
    setSelectedTrendDate(null);
  }, [tokenTrendGranularity]);

  const radius = compact ? 16 : 20;
  const pad = compact ? 16 : 22;

  // Zone 2: Token Panorama (4 mutually exclusive bar segments summing to tk.total)
  const tk = data.tokens;
  const reasoningClamped = Math.min(tk.reasoning, tk.output);
  const nonReasoningOutput = Math.max(0, tk.output - reasoningClamped);
  const tokenSegs = [
    { key: "cacheRead", label: t("tokCacheRead"), barVal: tk.cacheRead, displayVal: tk.cacheRead, color: "#34D399" },
    { key: "input", label: t("tokInputNew"), barVal: tk.inputUncached, displayVal: tk.inputUncached, color: "#5B9BFF" },
    { key: "output", label: t("tokOutput"), barVal: nonReasoningOutput, displayVal: tk.output, color: "#F08754" },
    { key: "reasoning", label: t("tokReasoning"), barVal: reasoningClamped, displayVal: tk.reasoning, color: "#C084FC" },
  ];
  const tokenBarTotal = Math.max(tk.total, 1);

  const activeTrendList = data.tokenTrends[tokenTrendGranularity] ?? data.tokenTrends.day;
  const maxTrendVal = Math.max(...activeTrendList.map((d) => d.tokens), 1);
  const selectedTrendEntry = selectedTrendDate
    ? activeTrendList.find((d) => d.date === selectedTrendDate) ?? null
    : null;

  const trendTitleMap: Record<TokenTrendGranularity, string> = {
    day: t("trendDayTitle"),
    week: t("trendWeekTitle"),
    month: t("trendMonthTitle"),
    year: t("trendYearTitle"),
  };

  // Zone 3: Unified Models / Agents rows
  const useTokensForModels = heroMetric === "tokens";
  const sortRank = <T extends { tokens: number; prompts: number }>(list: readonly T[]): T[] =>
    [...list].sort((a, b) =>
      useTokensForModels
        ? b.tokens - a.tokens || b.prompts - a.prompts
        : b.prompts - a.prompts || b.tokens - a.tokens,
    );

  const activeRankRows: RankRowDisplay[] =
    breakdownMode === "model_agent"
      ? sortRank(data.modelsRank).map((m) => ({
          key: m.key,
          badge: m.agentLabel,
          title: m.name,
          days: m.days,
          providerFamily: m.providerFamily,
          tokens: m.tokens,
          cacheHitPct: m.cacheHitPct,
          prompts: m.prompts,
          hours: m.hours,
          sessions: m.sessions,
          pctTokens: m.pctTokens,
          pctPrompts: m.pctPrompts,
        }))
      : sortRank(data.agentsRank).map((a) => ({
          key: a.agentLabel,
          title: a.agentLabel,
          days: a.days,
          providerFamily: a.providerFamily,
          tokens: a.tokens,
          cacheHitPct: a.cacheHitPct,
          prompts: a.prompts,
          hours: a.hours,
          sessions: a.sessions,
          pctTokens: a.pctTokens,
          pctPrompts: a.pctPrompts,
        }));

  const visibleRankRows = activeRankRows.slice(
    pages.models * PAGE_SIZE,
    (pages.models + 1) * PAGE_SIZE,
  );

  const wdLabels = [t("wdMon"), t("wdTue"), t("wdWed"), t("wdThu"), t("wdFri"), t("wdSat"), t("wdSun")];
  const wdPrompts = data.weekdayPrompts;
  const maxWd = Math.max(...wdPrompts, 1);
  const avgDailyPrompts =
    data.activeDays > 0 ? (data.totalPrompts / data.activeDays).toFixed(1) : "0";

  // Zone 4: 4 Dedicated Independent Lists
  const visibleThreads = data.topThreads.slice(
    pages.threads * PAGE_SIZE,
    (pages.threads + 1) * PAGE_SIZE,
  );
  const visibleProjects = data.topProjects.slice(
    pages.workspaces * BAR_PAGE_SIZE,
    (pages.workspaces + 1) * BAR_PAGE_SIZE,
  );
  const visibleSkills = data.topSkills.slice(
    pages.skills * BAR_PAGE_SIZE,
    (pages.skills + 1) * BAR_PAGE_SIZE,
  );
  const visibleTools = data.topTools.slice(
    pages.tools * BAR_PAGE_SIZE,
    (pages.tools + 1) * BAR_PAGE_SIZE,
  );

  const maxProj = Math.max(...data.topProjects.map((p) => p.prompts), 1);
  const maxSkill = Math.max(...data.topSkills.map((sk) => sk.calls), 1);
  const maxTool = Math.max(...data.topTools.map((tl) => tl.calls), 1);

  const tokenBaseNote =
    data.scope === "all" && tk.totalHostCount > 1
      ? tk.tokenHostCount >= tk.totalHostCount
        ? `${t("secTokenMergedPrefix")} ${tk.tokenHostCount} ${t("secTokenHostsUnit")}`
        : `${t("secTokenMergedPrefix")} ${tk.tokenHostCount}/${tk.totalHostCount} ${t("secTokenHostsUnit")}`
      : t("secTokenLocalNote");
  const tokenSourcesNote =
    tk.sources.length > 0 ? `${tokenBaseNote} · ${tk.sources.join(" · ")}` : tokenBaseNote;
  const tokenSubtitle =
    data.scope === "all" && tk.tokenHostCount > 1 ? t("tokenSubMerged") : t("tokenSub");

  const trendChartHeight = compact ? 148 : 192;
  const trendBarMaxH = compact ? 104 : 142;

  return (
    <View style={{ gap: compact ? 12 : 14, marginTop: 4 }}>
      {/* ZONE 2: Token Usage & Multi-Granularity Trend */}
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
          gap: compact ? 16 : 20,
        }}
      >
        {/* Top Tier: Total Tokens + Cache Hit + Breakdown */}
        <View style={{ gap: 10 }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 10,
            }}
          >
            <View style={{ gap: 4 }}>
              <Text
                style={{
                  color: palette.tokenCardMuted,
                  fontSize: 12,
                  fontWeight: "700",
                  letterSpacing: 0.4,
                  textTransform: "uppercase",
                }}
              >
                {t("totalTokensLabel")}
              </Text>
              <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
                <Text
                  style={{
                    color: palette.tokenCardFg,
                    fontSize: compact ? 38 : 48,
                    fontWeight: "800",
                    letterSpacing: -1.5,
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
            </View>
            <Text style={{ color: palette.tokenCardMuted, fontSize: 12 }}>{tokenSubtitle}</Text>
          </View>

          <View
            style={{
              height: 12,
              borderRadius: 999,
              flexDirection: "row",
              gap: 2,
              backgroundColor: "rgba(255,255,255,0.08)",
              overflow: "hidden",
            }}
          >
            {tk.total > 0
              ? tokenSegs
                  .filter((s) => s.barVal > 0)
                  .map((s) => (
                    <View
                      key={s.key}
                      style={{
                        flex: Math.max(s.barVal / tokenBarTotal, 0.015),
                        height: "100%",
                        borderRadius: 999,
                        backgroundColor: s.color,
                      }}
                    />
                  ))
              : null}
          </View>

          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: compact ? 10 : 18 }}>
            {tokenSegs.map((s) => (
              <View
                key={s.key}
                style={{
                  flex: compact ? undefined : 1,
                  width: compact ? "46%" : undefined,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 6,
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 }}>
                  <View style={{ width: 8, height: 8, borderRadius: 3, backgroundColor: s.color }} />
                  <Text numberOfLines={1} style={{ color: palette.tokenCardMuted, fontSize: 12, flexShrink: 1 }}>
                    {s.label}
                  </Text>
                </View>
                <Text style={{ color: palette.tokenCardFg, fontSize: 12.5, fontWeight: "700" }}>
                  {formatTokensCompact(s.displayVal)}
                </Text>
              </View>
            ))}
          </View>
        </View>

        <View style={{ height: 1, backgroundColor: "rgba(255,255,255,0.08)" }} />

        {/* Bottom Tier: Full-Width Tall Multi-Granularity Trend Chart */}
        <View style={{ gap: 12 }}>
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
              <Text style={{ color: palette.tokenCardFg, fontSize: 14, fontWeight: "700" }}>
                {trendTitleMap[tokenTrendGranularity]}
              </Text>
              <Text style={{ color: palette.tokenCardMuted, fontSize: 11.5 }}>
                {selectedTrendEntry
                  ? `${selectedTrendEntry.date} · ${formatTokensCompact(selectedTrendEntry.tokens)} tokens · ${selectedTrendEntry.prompts} ${t("promptsUnitShort")}`
                  : t("trendSub")}
              </Text>
            </View>

            <View
              style={{
                flexDirection: "row",
                padding: 3,
                borderRadius: 9,
                backgroundColor: "rgba(255,255,255,0.08)",
                gap: 2,
              }}
            >
              {(["day", "week", "month", "year"] as const).map((g) => {
                const active = tokenTrendGranularity === g;
                const labelMap: Record<TokenTrendGranularity, string> = {
                  day: t("granDay"),
                  week: t("granWeek"),
                  month: t("granMonth"),
                  year: t("granYear"),
                };
                return (
                  <Pressable
                    key={g}
                    accessibilityRole="button"
                    onPress={() => onTokenTrendGranularityChange(g)}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: 6,
                      backgroundColor: active ? "#F3F4F6" : "transparent",
                    }}
                  >
                    <Text
                      style={{
                        color: active ? "#11151C" : palette.tokenCardMuted,
                        fontSize: 11.5,
                        fontWeight: "600",
                      }}
                    >
                      {labelMap[g]}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <ScrollView
            ref={trendScroll}
            horizontal
            onContentSizeChange={() => trendScroll.current?.scrollToEnd({ animated: false })}
            contentContainerStyle={{
              flexGrow: 1,
              flexDirection: "row",
              justifyContent: "center",
              alignItems: "flex-end",
              gap: compact ? 5 : 10,
              height: trendChartHeight,
            }}
          >
            {activeTrendList.map((d) => {
              const isEmpty = d.tokens <= 0;
              const isPeak = !isEmpty && d.tokens === maxTrendVal;
              const barH = isEmpty ? 5 : Math.max(12, Math.round((d.tokens / maxTrendVal) * trendBarMaxH));
              const isSelected = selectedTrendDate === d.date;
              return (
                <Pressable
                  key={d.date}
                  accessibilityRole="button"
                  onPress={() => setSelectedTrendDate((prev) => (prev === d.date ? null : d.date))}
                  style={{
                    flex: 1,
                    minWidth: compact ? 34 : 44,
                    maxWidth: 150,
                    height: "100%",
                    justifyContent: "flex-end",
                    alignItems: "center",
                    gap: 5,
                    opacity: selectedTrendDate && !isSelected ? 0.45 : 1,
                  }}
                >
                  <Text
                    numberOfLines={1}
                    style={{
                      color: isPeak ? "#D9FA45" : palette.tokenCardMuted,
                      fontSize: compact ? 9 : 10.5,
                      fontWeight: isPeak || isSelected ? "700" : "500",
                    }}
                  >
                    {isEmpty ? "" : formatTokensCompact(d.tokens)}
                  </Text>
                  <View
                    style={{
                      width: "100%",
                      height: barH,
                      borderRadius: compact ? 5 : 7,
                      backgroundColor: isEmpty
                        ? "rgba(255,255,255,0.12)"
                        : isPeak
                          ? "#D9FA45"
                          : "#5B9BFF",
                    }}
                  />
                  <Text
                    numberOfLines={1}
                    style={{
                      color: isPeak || isSelected ? palette.tokenCardFg : palette.tokenCardMuted,
                      fontSize: compact ? 9.5 : 11,
                      fontWeight: isPeak || isSelected ? "700" : "500",
                    }}
                  >
                    {d.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      </View>

      {/* ZONE 3: Models & Agents + Usage Habits */}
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
        {t("secModelsHabitsTitle")}
      </Text>

      <View style={{ flexDirection: compact ? "column" : "row", gap: compact ? 10 : 12 }}>
        <InsightCard
          title={t("modelsAgentsCard")}
          subtitle={`${t("totalOnlyPrefix")} ${activeRankRows.length} ${t("itemsCountUnit")}`}
          flex={compact ? undefined : 1.18}
          radius={radius}
          pad={pad}
          gap={14}
          palette={palette}
          right={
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
          }
        >
          {visibleRankRows.length === 0 ? (
            <Text style={{ color: palette.insightMuted, fontSize: 13 }}>{t("noData")}</Text>
          ) : (
            <View style={{ flex: 1, gap: 12 }}>
              {visibleRankRows.map((row) => {
                const pct = useTokensForModels ? row.pctTokens : row.pctPrompts;
                const barColor = getProviderBarColor(row.providerFamily);
                const secondaryParts: string[] = [];
                if (row.prompts > 0) {
                  secondaryParts.push(
                    t("timesUnitShort") ? `${row.prompts}${t("timesUnitShort")}` : `${row.prompts}p`,
                  );
                }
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
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 }}>
                        <View style={{ width: 9, height: 9, borderRadius: 3, backgroundColor: barColor }} />
                        {row.badge ? (
                          <View
                            style={{
                              paddingHorizontal: 6,
                              paddingVertical: 1.5,
                              borderRadius: 5,
                              backgroundColor: palette.insightSubBg,
                            }}
                          >
                            <Text style={{ color: palette.insightMuted, fontSize: 10.5, fontWeight: "700" }}>
                              {row.badge}
                            </Text>
                          </View>
                        ) : null}
                        <Text
                          numberOfLines={1}
                          style={{ color: palette.insightFg, fontSize: 13.5, fontWeight: "700", flexShrink: 1 }}
                        >
                          {row.title}
                        </Text>
                        <Text style={{ color: palette.insightMuted, fontSize: 11.5 }}>
                          {`${row.days}${t("dayUnitShort")}`}
                        </Text>
                      </View>

                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                        {row.tokens > 0 ? (
                          <View
                            style={{
                              paddingHorizontal: 7,
                              paddingVertical: 2,
                              borderRadius: 999,
                              backgroundColor: palette.cacheBadgeBg,
                            }}
                          >
                            <Text style={{ color: palette.cacheBadgeFg, fontSize: 11, fontWeight: "700" }}>
                              {`${row.cacheHitPct}% hit`}
                            </Text>
                          </View>
                        ) : null}
                        {row.tokens > 0 ? (
                          <Text style={{ color: palette.insightFg, fontSize: 13, fontWeight: "700" }}>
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

                    <ProgressBar pct={pct} color={barColor} trackColor={palette.insightSubBg} />
                  </View>
                );
              })}

              <PaginationBar
                page={pages.models}
                totalItems={activeRankRows.length}
                palette={palette}
                itemsUnit={t("itemsCountUnit")}
                onChange={(next) => setPage("models", next)}
              />
            </View>
          )}
        </InsightCard>

        <InsightCard
          title={t("rhythmCard")}
          subtitle={t("rhythmSub")}
          flex={compact ? undefined : 0.82}
          radius={radius}
          pad={pad}
          gap={14}
          palette={palette}
        >
          <View style={{ flexDirection: "row", gap: 8 }}>
            <View style={{ flex: 1, backgroundColor: palette.insightSubBg, borderRadius: 12, padding: 10 }}>
              <Text style={{ color: palette.insightFg, fontSize: 21, fontWeight: "800" }}>
                {`${data.currentStreak} ${t("dayUnitShort")}`.trim()}
              </Text>
              <Text style={{ color: palette.insightMuted, fontSize: 11, marginTop: 3 }}>
                {t("streakCurrent")}
              </Text>
            </View>
            <View style={{ flex: 1, backgroundColor: palette.insightSubBg, borderRadius: 12, padding: 10 }}>
              <Text style={{ color: palette.insightFg, fontSize: 21, fontWeight: "800" }}>
                {`${data.longestStreak} ${t("dayUnitShort")}`.trim()}
              </Text>
              <Text style={{ color: palette.insightMuted, fontSize: 11, marginTop: 3 }}>
                {t("streakBest")}
              </Text>
            </View>
            <View style={{ flex: 1, backgroundColor: palette.insightSubBg, borderRadius: 12, padding: 10 }}>
              <Text style={{ color: palette.insightFg, fontSize: 21, fontWeight: "800" }}>
                {t("timesUnitShort") ? `${avgDailyPrompts} ${t("timesUnitShort")}` : avgDailyPrompts}
              </Text>
              <Text style={{ color: palette.insightMuted, fontSize: 11, marginTop: 3 }}>
                {t("avgActiveDay")}
              </Text>
            </View>
          </View>

          <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8, height: 118, marginTop: "auto" }}>
            {wdPrompts.map((val, idx) => {
              const isPeak = val > 0 && val === maxWd;
              const barH = val > 0 ? Math.max(10, Math.round((val / maxWd) * 70)) : 5;
              return (
                <View
                  key={idx}
                  style={{
                    flex: 1,
                    height: "100%",
                    justifyContent: "flex-end",
                    alignItems: "center",
                    gap: 4,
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
                    {val > 0 ? String(val) : ""}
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
                </View>
              );
            })}
          </View>
        </InsightCard>
      </View>

      {/* ZONE 4: 4 Dedicated Independent Cards (Threads · Workspaces · Skills · Ext Tools) */}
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
        {t("secDetailsTitle")}
      </Text>

      {/* Zone 4 Row A: Top Threads (5/page) | Top Workspaces (7/page) */}
      <View style={{ flexDirection: compact ? "column" : "row", gap: compact ? 10 : 12 }}>
        <InsightCard
          title={t("topThreadsCard")}
          subtitle={`${t("topThreadsSub")} · ${t("totalOnlyPrefix")} ${data.topThreads.length} ${t("itemsCountUnit")}`}
          flex={compact ? undefined : 1}
          radius={radius}
          pad={pad}
          gap={10}
          palette={palette}
        >
          {visibleThreads.length === 0 ? (
            <Text style={{ color: palette.insightMuted, fontSize: 13 }}>{t("noData")}</Text>
          ) : (
            <View style={{ flex: 1, gap: 4 }}>
              {visibleThreads.map((th, idx) => {
                const rank = pages.threads * PAGE_SIZE + idx + 1;
                const showHost = data.scope === "all" && data.includedHostLabels.length > 1;
                return (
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
                      backgroundColor: rank === 1 ? palette.insightSubBg : "transparent",
                    }}
                  >
                    <View
                      style={{
                        minWidth: 26,
                        height: 24,
                        paddingHorizontal: 5,
                        borderRadius: 7,
                        backgroundColor: "rgba(91, 155, 255, 0.16)",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Text style={{ color: "#3B82F6", fontSize: 11, fontWeight: "800" }}>
                        {`#${rank}`}
                      </Text>
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text numberOfLines={1} style={{ color: palette.insightFg, fontSize: 13, fontWeight: "600" }}>
                        {th.title}
                      </Text>
                      <Text numberOfLines={1} style={{ color: palette.insightMuted, fontSize: 11, marginTop: 1 }}>
                        {showHost
                          ? `${th.agentLabel} · ${th.model} · ${th.hostLabel}`
                          : `${th.agentLabel} · ${th.model}`}
                      </Text>
                    </View>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                      <Text style={{ color: palette.insightFg, fontSize: 12.5, fontWeight: "700" }}>
                        {`${th.prompts} ${t("promptsUnitShort")}`}
                      </Text>
                      {onOpenAgent ? <Icon name="ArrowUpRight" size={13} color={palette.insightMuted} /> : null}
                    </View>
                  </Pressable>
                );
              })}
              <PaginationBar
                page={pages.threads}
                totalItems={data.topThreads.length}
                palette={palette}
                itemsUnit={t("itemsCountUnit")}
                onChange={(next) => setPage("threads", next)}
              />
            </View>
          )}
        </InsightCard>

        <InsightCard
          title={t("workspacesCard")}
          subtitle={`${t("totalOnlyPrefix")} ${data.topProjects.length} ${t("workspacesCountUnit")}`}
          flex={compact ? undefined : 1}
          radius={radius}
          pad={pad}
          palette={palette}
        >
          {visibleProjects.length === 0 ? (
            <Text style={{ color: palette.insightMuted, fontSize: 13 }}>{t("noData")}</Text>
          ) : (
            <View style={{ flex: 1, gap: 10 }}>
              {visibleProjects.map((proj) => (
                <View key={proj.name} style={{ gap: 4 }}>
                  <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                    <Text numberOfLines={1} style={{ color: palette.insightFg, fontSize: 13, fontWeight: "600", flex: 1 }}>
                      {proj.name}
                    </Text>
                    <Text style={{ color: palette.insightMuted, fontSize: 12, fontWeight: "600" }}>
                      {`${proj.prompts.toLocaleString()} ${t("promptsUnitShort")}`}
                    </Text>
                  </View>
                  <ProgressBar
                    pct={(proj.prompts / maxProj) * 100}
                    color="#F08754"
                    trackColor={palette.insightSubBg}
                  />
                </View>
              ))}
              <PaginationBar
                page={pages.workspaces}
                totalItems={data.topProjects.length}
                pageSize={BAR_PAGE_SIZE}
                palette={palette}
                itemsUnit={t("itemsCountUnit")}
                onChange={(next) => setPage("workspaces", next)}
              />
            </View>
          )}
        </InsightCard>
      </View>

      {/* Zone 4 Row B: Skills Used (7/page) | MCP & Extension Tools (7/page) */}
      <View style={{ flexDirection: compact ? "column" : "row", gap: compact ? 10 : 12 }}>
        <InsightCard
          title={t("skillsCard")}
          subtitle={`${data.totalSkillCalls.toLocaleString()} ${t("skillsCountUnit")} · ${t("totalOnlyPrefix")} ${data.topSkills.length} ${t("itemsCountUnit")}`}
          flex={compact ? undefined : 1}
          radius={radius}
          pad={pad}
          palette={palette}
        >
          {visibleSkills.length === 0 ? (
            <Text style={{ color: palette.insightMuted, fontSize: 12.5, lineHeight: 19 }}>
              {t("noSkillsHint")}
            </Text>
          ) : (
            <View style={{ flex: 1, gap: 10 }}>
              {visibleSkills.map((sk) => (
                <View key={sk.name} style={{ gap: 4 }}>
                  <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
                      <View
                        style={{
                          paddingHorizontal: 6,
                          paddingVertical: 1.5,
                          borderRadius: 5,
                          backgroundColor: "rgba(167, 139, 250, 0.16)",
                        }}
                      >
                        <Text style={{ color: "#A78BFA", fontSize: 10, fontWeight: "700" }}>SKILL</Text>
                      </View>
                      <Text numberOfLines={1} style={{ color: palette.insightFg, fontSize: 12.5, fontWeight: "600", flexShrink: 1 }}>
                        {sk.name}
                      </Text>
                    </View>
                    <Text style={{ color: palette.insightMuted, fontSize: 12, fontWeight: "700" }}>
                      {`${sk.calls.toLocaleString()}${t("timesUnitShort") ? ` ${t("timesUnitShort")}` : ""} · ${sk.sessions} ${t("sessionsUnit")}`}
                    </Text>
                  </View>
                  <ProgressBar
                    pct={(sk.calls / maxSkill) * 100}
                    color="#A78BFA"
                    trackColor={palette.insightSubBg}
                  />
                </View>
              ))}
              <PaginationBar
                page={pages.skills}
                totalItems={data.topSkills.length}
                pageSize={BAR_PAGE_SIZE}
                palette={palette}
                itemsUnit={t("itemsCountUnit")}
                onChange={(next) => setPage("skills", next)}
              />
            </View>
          )}
        </InsightCard>

        <InsightCard
          title={t("toolsCard")}
          subtitle={`${data.totalToolCalls.toLocaleString()} ${t("toolCallsUnit")} · ${t("totalOnlyPrefix")} ${data.topTools.length} ${t("itemsCountUnit")}`}
          flex={compact ? undefined : 1}
          radius={radius}
          pad={pad}
          palette={palette}
        >
          {visibleTools.length === 0 ? (
            <Text style={{ color: palette.insightMuted, fontSize: 12.5, lineHeight: 19 }}>
              {t("noCustomToolsHint")}
            </Text>
          ) : (
            <View style={{ flex: 1, gap: 10 }}>
              {visibleTools.map((tl) => {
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
                        <Text numberOfLines={1} style={{ color: palette.insightFg, fontSize: 12.5, fontWeight: "600", flexShrink: 1 }}>
                          {shortName}
                        </Text>
                      </View>
                      <Text style={{ color: palette.insightMuted, fontSize: 12, fontWeight: "700" }}>
                        {t("timesUnitShort")
                          ? `${tl.calls.toLocaleString()} ${t("timesUnitShort")}`
                          : tl.calls.toLocaleString()}
                      </Text>
                    </View>
                    <ProgressBar
                      pct={(tl.calls / maxTool) * 100}
                      color="#5B9BFF"
                      trackColor={palette.insightSubBg}
                    />
                  </View>
                );
              })}
              <PaginationBar
                page={pages.tools}
                totalItems={data.topTools.length}
                pageSize={BAR_PAGE_SIZE}
                palette={palette}
                itemsUnit={t("itemsCountUnit")}
                onChange={(next) => setPage("tools", next)}
              />
            </View>
          )}
        </InsightCard>
      </View>
    </View>
  );
}
