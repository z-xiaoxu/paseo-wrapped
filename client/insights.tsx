import { useTranslation } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type {
  BreakdownMode,
  TokenTrendGranularity,
  TopLimit,
  WrappedMetric,
  WrappedStatsOutput,
} from "../shared/stats";
import { formatTokensCompact } from "./charts";
import { type BentoPalette, getProviderBarColor } from "./theme";
import { messages } from "./translations";

const TOP_LIMIT_OPTIONS: readonly TopLimit[] = [5, 10, 20, 50, 100];
const PAGE_SIZE = 10;

function getEffectiveTopOptions(totalCount: number): TopLimit[] {
  if (totalCount <= 5) return [];
  const opts: TopLimit[] = [];
  for (const n of TOP_LIMIT_OPTIONS) {
    opts.push(n);
    if (n >= totalCount) break;
  }
  return opts;
}

function formatListCountMeta(
  shownCount: number,
  totalCount: number,
  showingPrefix: string,
  totalPrefix: string,
  unit: string,
): string {
  if (totalCount === 0) return `${totalPrefix} 0 ${unit}`;
  if (shownCount >= totalCount) return `${totalPrefix} ${totalCount} ${unit}`;
  return `${showingPrefix} ${shownCount} / ${totalPrefix} ${totalCount} ${unit}`;
}

function TopLimitPills({
  value,
  totalCount,
  label,
  palette,
  onChange,
}: {
  value: TopLimit;
  totalCount: number;
  label: string;
  palette: BentoPalette;
  onChange: (limit: TopLimit) => void;
}) {
  const options = getEffectiveTopOptions(totalCount);
  if (options.length === 0) return null;
  const effectiveActive = options.includes(value) ? value : options[options.length - 1];

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        padding: 2,
        paddingLeft: 7,
        borderRadius: 7,
        backgroundColor: palette.pillGroupBg,
        gap: 2,
      }}
    >
      <Text
        style={{
          color: palette.pillInactiveFg,
          fontSize: 10.5,
          fontWeight: "600",
          marginRight: 3,
        }}
      >
        {label}
      </Text>
      {options.map((n) => {
        const active = effectiveActive === n;
        return (
          <Pressable
            key={n}
            accessibilityRole="button"
            accessibilityLabel={`${label} ${n}`}
            onPress={() => onChange(n)}
            style={{
              paddingHorizontal: 6,
              paddingVertical: 3,
              borderRadius: 5,
              backgroundColor: active ? palette.pillActiveBg : "transparent",
            }}
          >
            <Text
              style={{
                color: active ? palette.pillActiveFg : palette.pillInactiveFg,
                fontSize: 10.5,
                fontWeight: "600",
              }}
            >
              {String(n)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function PaginationBar({
  page,
  totalItems,
  palette,
  itemsUnit,
  onChange,
}: {
  page: number;
  totalItems: number;
  palette: BentoPalette;
  itemsUnit: string;
  onChange: (nextPage: number) => void;
}) {
  const totalPages = Math.ceil(totalItems / PAGE_SIZE);
  if (totalPages <= 1) return null;

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingTop: 10,
        marginTop: 4,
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

export function DeepInsightsSection({
  data,
  heroMetric,
  compact,
  palette,
  breakdownMode,
  onBreakdownModeChange,
  tokenTrendGranularity,
  onTokenTrendGranularityChange,
  modelsTopLimit,
  onModelsTopLimitChange,
  threadsTopLimit,
  onThreadsTopLimitChange,
  workspacesTopLimit,
  onWorkspacesTopLimitChange,
  skillsTopLimit,
  onSkillsTopLimitChange,
  toolsTopLimit,
  onToolsTopLimitChange,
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
  modelsTopLimit: TopLimit;
  onModelsTopLimitChange: (limit: TopLimit) => void;
  threadsTopLimit: TopLimit;
  onThreadsTopLimitChange: (limit: TopLimit) => void;
  workspacesTopLimit: TopLimit;
  onWorkspacesTopLimitChange: (limit: TopLimit) => void;
  skillsTopLimit: TopLimit;
  onSkillsTopLimitChange: (limit: TopLimit) => void;
  toolsTopLimit: TopLimit;
  onToolsTopLimitChange: (limit: TopLimit) => void;
  onOpenAgent?: (agentId: string, serverId?: string) => void;
}) {
  const { t } = useTranslation(messages);
  const [selectedTrendDate, setSelectedTrendDate] = useState<string | null>(null);
  const [selectedWeekday, setSelectedWeekday] = useState<number | null>(null);

  const [modelsPage, setModelsPage] = useState(0);
  const [threadsPage, setThreadsPage] = useState(0);
  const [workspacesPage, setWorkspacesPage] = useState(0);
  const [skillsPage, setSkillsPage] = useState(0);
  const [toolsPage, setToolsPage] = useState(0);

  useEffect(() => {
    setModelsPage(0);
    setThreadsPage(0);
    setWorkspacesPage(0);
    setSkillsPage(0);
    setToolsPage(0);
  }, [data.hostLabel, data.scope, data.activeMonth, data.totalPrompts]);

  useEffect(() => { setModelsPage(0); }, [breakdownMode, modelsTopLimit]);
  useEffect(() => { setThreadsPage(0); }, [threadsTopLimit]);
  useEffect(() => { setWorkspacesPage(0); }, [workspacesTopLimit]);
  useEffect(() => { setSkillsPage(0); }, [skillsTopLimit]);
  useEffect(() => { setToolsPage(0); }, [toolsTopLimit]);
  useEffect(() => { setSelectedTrendDate(null); }, [tokenTrendGranularity]);

  const radius = compact ? 16 : 20;
  const pad = compact ? 16 : 22;

  // Zone 2: Token Panorama
  // Reasoning is a subset of Output in Codex/Pi logs, so the bar splits Output into
  // non-reasoning output + reasoning to keep all 4 bar segments mutually exclusive and sum to tk.total.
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

  // Zone 3: Models & Agents + Usage Habits (locked to prompts)
  const useTokensForModels = heroMetric === "tokens";
  const sortedModels = [...data.modelsRank]
    .sort((a, b) =>
      useTokensForModels
        ? b.tokens - a.tokens || b.prompts - a.prompts
        : b.prompts - a.prompts || b.tokens - a.tokens,
    )
    .slice(0, modelsTopLimit);

  const sortedAgents = [...data.agentsRank]
    .sort((a, b) =>
      useTokensForModels
        ? b.tokens - a.tokens || b.prompts - a.prompts
        : b.prompts - a.prompts || b.tokens - a.tokens,
    )
    .slice(0, modelsTopLimit);

  const visibleModels = sortedModels.slice(modelsPage * PAGE_SIZE, (modelsPage + 1) * PAGE_SIZE);
  const visibleAgents = sortedAgents.slice(modelsPage * PAGE_SIZE, (modelsPage + 1) * PAGE_SIZE);

  const wdLabels = [
    t("wdMon"),
    t("wdTue"),
    t("wdWed"),
    t("wdThu"),
    t("wdFri"),
    t("wdSat"),
    t("wdSun"),
  ];
  const wdPrompts = data.weekdays.prompts;
  const maxWd = Math.max(...wdPrompts, 1);
  const avgDailyPrompts =
    data.activeDays > 0 ? (data.totalPrompts / data.activeDays).toFixed(1) : "0";

  // Zone 4: 4 Dedicated Independent Lists
  const cappedThreads = data.topThreads.slice(0, threadsTopLimit);
  const visibleThreads = cappedThreads.slice(
    threadsPage * PAGE_SIZE,
    (threadsPage + 1) * PAGE_SIZE,
  );

  const cappedProjects = data.topProjects.slice(0, workspacesTopLimit);
  const visibleProjects = cappedProjects.slice(
    workspacesPage * PAGE_SIZE,
    (workspacesPage + 1) * PAGE_SIZE,
  );

  const cappedSkills = data.topSkills.slice(0, skillsTopLimit);
  const visibleSkills = cappedSkills.slice(
    skillsPage * PAGE_SIZE,
    (skillsPage + 1) * PAGE_SIZE,
  );

  const cappedTools = data.topTools.slice(0, toolsTopLimit);
  const visibleTools = cappedTools.slice(
    toolsPage * PAGE_SIZE,
    (toolsPage + 1) * PAGE_SIZE,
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
    tk.sources.length > 0
      ? `${tokenBaseNote} · ${tk.sources.join(" · ")}`
      : tokenBaseNote;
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

        {/* Bottom Tier: Full-width Token Trend (Day / Week / Month / Year) */}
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
              <Text numberOfLines={1} style={{ color: palette.tokenCardMuted, fontSize: 11.5 }}>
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
                const lbl =
                  g === "day"
                    ? t("granDay")
                    : g === "week"
                      ? t("granWeek")
                      : g === "month"
                        ? t("granMonth")
                        : t("granYear");
                return (
                  <Pressable
                    key={g}
                    accessibilityRole="button"
                    onPress={() => onTokenTrendGranularityChange(g)}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 4,
                      borderRadius: 7,
                      backgroundColor: active ? "#F3F4F6" : "transparent",
                    }}
                  >
                    <Text
                      style={{
                        color: active ? "#11151C" : "#9CA3AF",
                        fontSize: 12,
                        fontWeight: "600",
                      }}
                    >
                      {lbl}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View
            style={{
              flexDirection: "row",
              alignItems: "flex-end",
              gap: compact ? 5 : 10,
              height: trendChartHeight,
            }}
          >
            {activeTrendList.map((d) => {
              const empty = d.tokens <= 0;
              const isPeak = !empty && d.tokens === maxTrendVal;
              const isSelected = selectedTrendDate === d.date;
              const barH = empty
                ? 5
                : Math.max(12, Math.round((d.tokens / maxTrendVal) * trendBarMaxH));
              return (
                <Pressable
                  key={d.date}
                  accessibilityRole="button"
                  onPress={() => setSelectedTrendDate((prev) => (prev === d.date ? null : d.date))}
                  style={{
                    flex: 1,
                    height: "100%",
                    justifyContent: "flex-end",
                    alignItems: "center",
                    gap: 6,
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
                    {empty ? "" : formatTokensCompact(d.tokens)}
                  </Text>
                  <View
                    style={{
                      width: "100%",
                      maxWidth: tokenTrendGranularity === "year" ? 96 : undefined,
                      height: barH,
                      borderRadius: 7,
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
                      color: isSelected || isPeak ? palette.tokenCardFg : palette.tokenCardMuted,
                      fontSize: compact ? 9.5 : 11.5,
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

      {/* ZONE 3: Models & Usage Habits */}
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
        {/* Card 3A: Models & Agents Breakdown */}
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
            <View style={{ gap: 2 }}>
              <Text style={{ color: palette.insightFg, fontSize: 15, fontWeight: "800" }}>
                {t("modelsAgentsCard")}
              </Text>
              <Text style={{ color: palette.insightMuted, fontSize: 11 }}>
                {formatListCountMeta(
                  breakdownMode === "model_agent" ? sortedModels.length : sortedAgents.length,
                  breakdownMode === "model_agent" ? data.modelsRank.length : data.agentsRank.length,
                  t("showingTopPrefix"),
                  t("totalOnlyPrefix"),
                  t("itemsCountUnit"),
                )}
              </Text>
            </View>

            <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
              <TopLimitPills
                value={modelsTopLimit}
                totalCount={
                  breakdownMode === "model_agent" ? data.modelsRank.length : data.agentsRank.length
                }
                label={t("topLimitLabel")}
                palette={palette}
                onChange={onModelsTopLimitChange}
              />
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
          </View>

          {breakdownMode === "model_agent" ? (
            visibleModels.length === 0 ? (
              <Text style={{ color: palette.insightMuted, fontSize: 13 }}>{t("noData")}</Text>
            ) : (
              <View style={{ gap: 12 }}>
                {visibleModels.map((row) => {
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
                        <View
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 6,
                            flexShrink: 1,
                            flexWrap: "wrap",
                          }}
                        >
                          <View style={{ width: 8, height: 8, borderRadius: 3, backgroundColor: barColor }} />
                          <View
                            style={{
                              paddingHorizontal: 6,
                              paddingVertical: 2,
                              borderRadius: 5,
                              backgroundColor: palette.insightSubBg,
                            }}
                          >
                            <Text style={{ color: palette.insightMuted, fontSize: 10.5, fontWeight: "700" }}>
                              {row.agentLabel}
                            </Text>
                          </View>
                          <Text numberOfLines={1} style={{ color: palette.insightFg, fontSize: 13, fontWeight: "700" }}>
                            {row.name}
                          </Text>
                          <Text style={{ color: palette.insightMuted, fontSize: 11 }}>
                            {`${row.days}${t("dayUnitShort")}`}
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
                              <Text style={{ color: palette.cacheBadgeFg, fontSize: 10.5, fontWeight: "700" }}>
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
                <PaginationBar
                  page={modelsPage}
                  totalItems={sortedModels.length}
                  palette={palette}
                  itemsUnit={t("itemsCountUnit")}
                  onChange={setModelsPage}
                />
              </View>
            )
          ) : visibleAgents.length === 0 ? (
            <Text style={{ color: palette.insightMuted, fontSize: 13 }}>{t("noData")}</Text>
          ) : (
            <View style={{ gap: 12 }}>
              {visibleAgents.map((row) => {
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
                        <View style={{ width: 9, height: 9, borderRadius: 3, backgroundColor: barColor }} />
                        <Text style={{ color: palette.insightFg, fontSize: 13.5, fontWeight: "700" }}>
                          {row.agentLabel}
                        </Text>
                        <Text style={{ color: palette.insightMuted, fontSize: 11 }}>
                          {`${row.days}${t("dayUnitShort")}`}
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
                            <Text style={{ color: palette.cacheBadgeFg, fontSize: 10.5, fontWeight: "700" }}>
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
              <PaginationBar
                page={modelsPage}
                totalItems={sortedAgents.length}
                palette={palette}
                itemsUnit={t("itemsCountUnit")}
                onChange={setModelsPage}
              />
            </View>
          )}
        </View>

        {/* Card 3B: Usage Habits (locked to prompts) */}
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
                ? `${wdLabels[selectedWeekday]} · ${wdPrompts[selectedWeekday] ?? 0} ${t("promptsUnitShort")}`
                : t("rhythmSub")}
            </Text>
          </View>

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

          <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8, height: 118 }}>
            {wdPrompts.map((val, idx) => {
              const isPeak = val > 0 && val === maxWd;
              const barH = val > 0 ? Math.max(10, Math.round((val / maxWd) * 70)) : 5;
              const isSelected = selectedWeekday === idx;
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
                </Pressable>
              );
            })}
          </View>
        </View>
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

      {/* Zone 4 Row A: Top Threads | Top Workspaces */}
      <View style={{ flexDirection: compact ? "column" : "row", gap: compact ? 10 : 12 }}>
        {/* Card 4A: Top Threads */}
        <View
          style={{
            flex: compact ? undefined : 1,
            backgroundColor: palette.insightBg,
            borderRadius: radius,
            padding: pad,
            borderWidth: 1,
            borderColor: palette.insightBorder,
            gap: 10,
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
                {t("topThreadsCard")}
              </Text>
              <Text style={{ color: palette.insightMuted, fontSize: 11 }}>
                {`${t("topThreadsSub")} · ${formatListCountMeta(
                  cappedThreads.length,
                  data.topThreads.length,
                  t("showingTopPrefix"),
                  t("totalOnlyPrefix"),
                  t("itemsCountUnit"),
                )}`}
              </Text>
            </View>
            <TopLimitPills
              value={threadsTopLimit}
              totalCount={data.topThreads.length}
              label={t("topLimitLabel")}
              palette={palette}
              onChange={onThreadsTopLimitChange}
            />
          </View>

          {visibleThreads.length === 0 ? (
            <Text style={{ color: palette.insightMuted, fontSize: 13 }}>{t("noData")}</Text>
          ) : (
            <View style={{ gap: 4 }}>
              {visibleThreads.map((th, idx) => {
                const rank = threadsPage * PAGE_SIZE + idx + 1;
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
                page={threadsPage}
                totalItems={cappedThreads.length}
                palette={palette}
                itemsUnit={t("itemsCountUnit")}
                onChange={setThreadsPage}
              />
            </View>
          )}
        </View>

        {/* Card 4B: Top Workspaces */}
        <View
          style={{
            flex: compact ? undefined : 1,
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
                {t("workspacesCard")}
              </Text>
              <Text style={{ color: palette.insightMuted, fontSize: 11 }}>
                {formatListCountMeta(
                  cappedProjects.length,
                  data.topProjects.length,
                  t("showingTopPrefix"),
                  t("totalOnlyPrefix"),
                  t("workspacesCountUnit"),
                )}
              </Text>
            </View>
            <TopLimitPills
              value={workspacesTopLimit}
              totalCount={data.topProjects.length}
              label={t("topLimitLabel")}
              palette={palette}
              onChange={onWorkspacesTopLimitChange}
            />
          </View>

          {visibleProjects.length === 0 ? (
            <Text style={{ color: palette.insightMuted, fontSize: 13 }}>{t("noData")}</Text>
          ) : (
            <View style={{ gap: 10 }}>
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
              <PaginationBar
                page={workspacesPage}
                totalItems={cappedProjects.length}
                palette={palette}
                itemsUnit={t("itemsCountUnit")}
                onChange={setWorkspacesPage}
              />
            </View>
          )}
        </View>
      </View>

      {/* Zone 4 Row B: Skills Used | MCP & Extension Tools */}
      <View style={{ flexDirection: compact ? "column" : "row", gap: compact ? 10 : 12 }}>
        {/* Card 4C: Skills Used */}
        <View
          style={{
            flex: compact ? undefined : 1,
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
                {t("skillsCard")}
              </Text>
              <Text style={{ color: palette.insightMuted, fontSize: 11 }}>
                {`${data.totalSkillCalls.toLocaleString()} ${t("skillsCountUnit")} · ${formatListCountMeta(
                  cappedSkills.length,
                  data.topSkills.length,
                  t("showingTopPrefix"),
                  t("totalOnlyPrefix"),
                  t("itemsCountUnit"),
                )}`}
              </Text>
            </View>
            <TopLimitPills
              value={skillsTopLimit}
              totalCount={data.topSkills.length}
              label={t("topLimitLabel")}
              palette={palette}
              onChange={onSkillsTopLimitChange}
            />
          </View>

          {visibleSkills.length === 0 ? (
            <Text style={{ color: palette.insightMuted, fontSize: 12.5, lineHeight: 19 }}>
              {t("noSkillsHint")}
            </Text>
          ) : (
            <View style={{ gap: 10 }}>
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
                        width: `${Math.max(4, Math.round((sk.calls / maxSkill) * 100))}%`,
                        borderRadius: 999,
                        backgroundColor: "#A78BFA",
                      }}
                    />
                  </View>
                </View>
              ))}
              <PaginationBar
                page={skillsPage}
                totalItems={cappedSkills.length}
                palette={palette}
                itemsUnit={t("itemsCountUnit")}
                onChange={setSkillsPage}
              />
            </View>
          )}
        </View>

        {/* Card 4D: MCP & Extension Tools */}
        <View
          style={{
            flex: compact ? undefined : 1,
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
                {t("toolsCard")}
              </Text>
              <Text style={{ color: palette.insightMuted, fontSize: 11 }}>
                {`${data.totalToolCalls.toLocaleString()} ${t("toolCallsUnit")} · ${formatListCountMeta(
                  cappedTools.length,
                  data.topTools.length,
                  t("showingTopPrefix"),
                  t("totalOnlyPrefix"),
                  t("itemsCountUnit"),
                )}`}
              </Text>
            </View>
            <TopLimitPills
              value={toolsTopLimit}
              totalCount={data.topTools.length}
              label={t("topLimitLabel")}
              palette={palette}
              onChange={onToolsTopLimitChange}
            />
          </View>

          {visibleTools.length === 0 ? (
            <Text style={{ color: palette.insightMuted, fontSize: 12.5, lineHeight: 19 }}>
              {t("noCustomToolsHint")}
            </Text>
          ) : (
            <View style={{ gap: 10 }}>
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
              <PaginationBar
                page={toolsPage}
                totalItems={cappedTools.length}
                palette={palette}
                itemsUnit={t("itemsCountUnit")}
                onChange={setToolsPage}
              />
            </View>
          )}
        </View>
      </View>
    </View>
  );
}
