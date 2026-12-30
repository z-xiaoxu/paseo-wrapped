import {
  type PluginScreenProps,
  useRpc,
  useSettings,
  useTranslation,
} from "@getpaseo/plugin/client";
import { Icon, Loading, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import {
  type WrappedMetric,
  type WrappedPrefs,
  type WrappedStatsOutput,
  getWrappedStatsRpc,
  wrappedPrefsSettings,
} from "../shared/stats";
import {
  ActivityHeatmap,
  HourlyBarChart,
  StackedBarChart,
  formatTokensCompact,
} from "./charts";
import { DateRangePicker } from "./date-range-picker";
import { type DrilldownKind, DrilldownModal, formatHourLabel } from "./drilldown";
import { DeepInsightsSection } from "./insights";
import { getProviderColor, orderProviders, resolvePalette } from "./theme";
import { messages } from "./translations";
import { exportWrappedPosterPng } from "./web";

const DEFAULT_PREFS: WrappedPrefs = {
  visualStyle: "wrapped",
  scope: "local",
  range: "30d",
  selectedMonth: null,
  breakdownMode: "model_agent",
  tokenTrendGranularity: "day",
};

const sessionPrefsByHost = new Map<string, WrappedPrefs>();
const pendingSaveByHost = new Map<string, { prefs: WrappedPrefs; retried: boolean }>();

function PillButton({
  label,
  active,
  onPress,
  activeBg,
  activeFg,
  inactiveFg,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  activeBg: string;
  activeFg: string;
  inactiveFg: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={{
        paddingHorizontal: 9,
        paddingVertical: 6,
        borderRadius: 7,
        backgroundColor: active ? activeBg : "transparent",
      }}
    >
      <Text
        style={{
          color: active ? activeFg : inactiveFg,
          fontSize: 12,
          fontWeight: "600",
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function WrappedScreen({ theme, layout, host, navigation }: PluginScreenProps) {
  const { t, locale } = useTranslation(messages);
  const toast = useToast();
  const fetchStats = useRpc(getWrappedStatsRpc);
  const settings = useSettings(wrappedPrefsSettings);

  const [prefs, setPrefs] = useState<WrappedPrefs>(
    () => sessionPrefsByHost.get(host.id) ?? DEFAULT_PREFS,
  );
  const [saveTick, setSaveTick] = useState(0);
  const hydratedHostRef = useRef<string | null>(null);

  useEffect(() => {
    const cached = sessionPrefsByHost.get(host.id);
    setPrefs(cached ?? DEFAULT_PREFS);
    hydratedHostRef.current = null;
  }, [host.id]);

  useEffect(() => {
    if (settings.status !== "ready") return;
    if (hydratedHostRef.current !== host.id) {
      hydratedHostRef.current = host.id;
      const pending = pendingSaveByHost.get(host.id)?.prefs;
      const merged: WrappedPrefs = pending ?? { ...DEFAULT_PREFS, ...settings.values };
      sessionPrefsByHost.set(host.id, merged);
      setPrefs(merged);
    }
  }, [host.id, settings]);

  // Serialize settings saves per host outside React state updaters to avoid revision races
  // and prevent pending writes from leaking across hosts.
  useEffect(() => {
    if (settings.status !== "ready" || settings.saving) return;
    const queued = pendingSaveByHost.get(host.id);
    if (!queued) return;
    pendingSaveByHost.delete(host.id);
    void settings.save(queued.prefs, settings.revision).then((ok) => {
      if (!ok && !queued.retried && !pendingSaveByHost.has(host.id)) {
        pendingSaveByHost.set(host.id, { prefs: queued.prefs, retried: true });
      }
    });
  }, [host.id, settings, saveTick]);

  const updatePrefs = useCallback(
    (patch: Partial<WrappedPrefs>) => {
      const current = sessionPrefsByHost.get(host.id) ?? DEFAULT_PREFS;
      const next: WrappedPrefs = { ...current, ...patch };
      sessionPrefsByHost.set(host.id, next);
      pendingSaveByHost.set(host.id, { prefs: next, retried: false });
      hydratedHostRef.current = host.id;
      setPrefs(next);
      setSaveTick((n) => n + 1);
    },
    [host.id],
  );

  const {
    visualStyle,
    scope,
    range,
    breakdownMode,
    tokenTrendGranularity,
  } = prefs;
  const selectedMonth = prefs.selectedMonth ?? undefined;

  const [showPicker, setShowPicker] = useState(false);
  const [drilldown, setDrilldown] = useState<DrilldownKind>(null);
  const [selectedHourHint, setSelectedHourHint] = useState<number | null>(null);
  const [selectedCellDate, setSelectedCellDate] = useState<string | null>(null);
  const heatmapScroll = useRef<React.ElementRef<typeof ScrollView>>(null);

  const now = new Date();
  const tzOffset = now.getTimezoneOffset();
  const today = new Date(now.getTime() - tzOffset * 60_000).toISOString().slice(0, 10);
  const custom = typeof range === "object" ? range : undefined;
  const month = range === "month" ? selectedMonth : undefined;
  const palette = useMemo(() => resolvePalette(visualStyle, theme), [visualStyle, theme]);

  const query = useQuery({
    queryKey: ["paseo-wrapped", host.id, scope, range, month, tzOffset, today],
    queryFn: () =>
      fetchStats({
        scope,
        range,
        month,
        timezoneOffsetMinutes: tzOffset,
      }),
    staleTime: 20_000,
  });

  const data = query.data;
  const compact = layout.compact;

  // Locked, unambiguous semantics:
  // - Hero & model ranking use Tokens whenever all included hosts have CLI token logs fused
  // - Falls back to Prompts if no token logs exist or if some remote hosts lack SSH token log access
  // - Busiest hour & heatmap stay locked to Prompts
  const heroMetric: WrappedMetric =
    data && data.tokens.total > 0 && !data.tokens.localOnlyInAllHosts ? "tokens" : "prompts";

  const availableMonths = data?.availableMonths ?? [];
  const displayedMonth =
    data?.activeMonth ??
    selectedMonth ??
    availableMonths[availableMonths.length - 1] ??
    today.slice(0, 7);
  const monthIdx = availableMonths.indexOf(displayedMonth);

  const periodKey = typeof range === "object"
    ? `${range.start}_${range.end}`
    : range === "month" ? displayedMonth : range;
  const viewKey = `${host.id}:${scope}:${periodKey}`;
  const periodLabel = useMemo(() => {
    if (custom) return custom.start === custom.end ? custom.start : `${custom.start} – ${custom.end}`;
    if (range === "1d") return `${t("period1d")} · ${today}`;
    if (range === "7d") return t("period7d");
    if (range === "30d") return t("period30d");
    if (range === "month") return `${displayedMonth} ${t("periodMonthSuffix")}`;
    return t("periodAll");
  }, [custom, range, displayedMonth, today, t]);

  useEffect(() => {
    setSelectedHourHint(null);
    setSelectedCellDate(null);
  }, [viewKey]);

  const handleStepMonth = (delta: -1 | 1) => {
    if (availableMonths.length === 0) return;
    const baseIdx = monthIdx >= 0 ? monthIdx : availableMonths.length - 1;
    const nextIdx = Math.max(0, Math.min(availableMonths.length - 1, baseIdx + delta));
    updatePrefs({ selectedMonth: availableMonths[nextIdx], range: "month" });
  };

  const openAgentHandler = navigation?.openAgent
    ? (agentId: string, serverId?: string) => {
        navigation.openAgent({
          agentId,
          serverId,
          ...(navigation.supportsFocusHost ? { focusHost: true } : {}),
        });
      }
    : undefined;

  const formatMainSub = (mm: WrappedStatsOutput["mainModel"][WrappedMetric], m: WrappedMetric) => {
    const agentPart = mm.agentLabel ? `${mm.agentLabel} · ` : "";
    if (m === "tokens") {
      return `${agentPart}${formatTokensCompact(mm.value)} ${t("tokensUnit")} · ${mm.days} ${t("forDaysUnit")}`;
    }
    return `${agentPart}${t("forDaysPrefix")}${mm.days} ${t("forDaysUnit")}`;
  };

  const handleExport = () => {
    if (!data) return;
    const mm = data.mainModel[heroMetric];
    const bh = data.busiestHour;
    const scopeBadge =
      data.scope === "all" && data.includedHostLabels.length > 1
        ? `${t("scopeAll")} (${data.includedHostLabels.length})`
        : data.hostLabel;

    const ok = exportWrappedPosterPng(data, heroMetric, palette, {
      brandTitle: t("brandTitle"),
      periodLabel,
      scopeBadge,
      mainModelKicker: t("mainModelKicker"),
      mainModelSub: formatMainSub(mm, heroMetric),
      concurrentLabel: t("concurrentLabel"),
      hoursLabel: t("hoursLabel"),
      busiestLabel: t("busiestLabel"),
      busiestValue: data.totalPrompts > 0 ? formatHourLabel(bh, locale) : "—",
      promptsLabel: t("promptsLabel"),
      threadLabel: t("threadLabel"),
      activeDaysLabel: t("activeDaysLabel"),
      filename: `paseo-wrapped-${periodKey}.png`,
    });
    if (ok) {
      toast.show(t("exportSuccess"), { variant: "success" });
    } else {
      toast.show(t("exportUnsupported"), { variant: "info" });
    }
  };

  const cardRadius = compact ? 16 : 20;
  const cardPad = compact ? 16 : 22;
  const bigNumSize = compact ? 38 : 52;
  const labelSize = compact ? 13 : 15;
  const cardBorderStyle =
    palette.cardBorder !== "transparent"
      ? { borderWidth: 1, borderColor: palette.cardBorder }
      : {};

  if (query.isPending && !data) {
    return (
      <View style={{ flex: 1, backgroundColor: palette.canvasBg, justifyContent: "center" }}>
        <Loading />
      </View>
    );
  }

  if (query.isError && !data) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: palette.canvasBg,
          justifyContent: "center",
          alignItems: "center",
          padding: 24,
          gap: 12,
        }}
      >
        <Text style={{ color: palette.headerFg, fontSize: 15, fontWeight: "600" }}>
          {t("loadError")}
        </Text>
        <Text style={{ color: palette.headerMuted, fontSize: 13 }}>
          {query.error instanceof Error ? query.error.message : String(query.error)}
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => void query.refetch()}
          style={{
            paddingHorizontal: 14,
            paddingVertical: 8,
            borderRadius: 9,
            backgroundColor: palette.pillActiveBg,
          }}
        >
          <Text style={{ color: palette.pillActiveFg, fontSize: 13, fontWeight: "600" }}>
            {t("retry")}
          </Text>
        </Pressable>
      </View>
    );
  }

  if (!data) return null;

  const mainModel = data.mainModel[heroMetric];
  const mainModelSub = formatMainSub(mainModel, heroMetric);
  const activeProviders = orderProviders(data.providers[heroMetric]);
  const peakHoursDisplay =
    data.peakDayHours.hours >= 10
      ? String(Math.round(data.peakDayHours.hours))
      : String(data.peakDayHours.hours);
  const busiestHour = data.busiestHour;
  const selectedCellHint = selectedCellDate
    ? data.heatmap.find((c) => c.date === selectedCellDate) ?? null
    : null;

  const renderHeroCard = () => (
    <Pressable
      accessibilityRole="button"
      onPress={() => setDrilldown("model")}
      style={{
        flex: compact ? undefined : 0.96,
        backgroundColor: palette.heroBg,
        borderRadius: cardRadius,
        padding: cardPad,
        minHeight: compact ? 330 : 464,
        justifyContent: "space-between",
        ...cardBorderStyle,
      }}
    >
      <View>
        <Text style={{ color: palette.heroMuted, fontSize: 15, fontWeight: "500", marginBottom: 8 }}>
          {t("mainModelKicker")}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 6 }}>
          <Icon name="Sparkles" size={compact ? 24 : 28} color={palette.heroAccent} />
          <Text
            numberOfLines={2}
            style={{
              color: palette.heroAccent,
              fontSize: compact ? 28 : 36,
              fontWeight: "800",
              letterSpacing: -0.8,
              flexShrink: 1,
            }}
          >
            {mainModel.name}
          </Text>
        </View>
        <Text
          style={{
            color: palette.heroFg,
            fontSize: compact ? 14 : 16,
            fontWeight: "600",
            opacity: 0.9,
            marginBottom: 14,
          }}
        >
          {mainModelSub}
        </Text>

        {activeProviders.length > 0 ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12, marginBottom: 12 }}>
            {activeProviders.map((prov) => (
              <View key={prov} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <View
                  style={{
                    width: 10,
                    height: 10,
                    borderRadius: 3,
                    backgroundColor: getProviderColor(prov),
                  }}
                />
                <Text style={{ color: palette.heroFg, fontSize: 12.5, fontWeight: "600", opacity: 0.9 }}>
                  {prov}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>

      <StackedBarChart
        buckets={data.buckets}
        metric={heroMetric}
        compact={compact}
        palette={palette}
      />
    </Pressable>
  );

  const renderRightCards = () => (
    <View style={{ flex: compact ? undefined : 1.04, gap: compact ? 10 : 12 }}>
      {/* Row 1: Peak Concurrency + Peak Day Hours */}
      <View style={{ flexDirection: "row", gap: compact ? 10 : 12 }}>
        <Pressable
          accessibilityRole="button"
          onPress={() => setDrilldown("concurrent")}
          style={{
            flex: compact ? 1 : 1.24,
            backgroundColor: palette.blueBg,
            borderRadius: cardRadius,
            padding: cardPad,
            justifyContent: "center",
            ...cardBorderStyle,
          }}
        >
          <Text
            style={{
              color: palette.blueFg,
              fontSize: bigNumSize,
              fontWeight: "800",
              letterSpacing: -1.5,
              lineHeight: bigNumSize * 1.04,
            }}
          >
            {data.peakConcurrent.count}
          </Text>
          <Text style={{ color: palette.blueMuted, fontSize: labelSize, fontWeight: "500", marginTop: 4 }}>
            {t("concurrentLabel")}
          </Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          onPress={() => setDrilldown("hours")}
          style={{
            flex: 1,
            backgroundColor: palette.pinkBg,
            borderRadius: cardRadius,
            padding: cardPad,
            justifyContent: "center",
            ...cardBorderStyle,
          }}
        >
          <Text
            style={{
              color: palette.pinkFg,
              fontSize: bigNumSize,
              fontWeight: "800",
              letterSpacing: -1.5,
              lineHeight: bigNumSize * 1.04,
            }}
          >
            {peakHoursDisplay}
          </Text>
          <Text style={{ color: palette.pinkMuted, fontSize: labelSize, fontWeight: "500", marginTop: 4 }}>
            {t("hoursLabel")}
          </Text>
        </Pressable>
      </View>

      {/* Row 2: Busiest Hour + 24h Bars (locked to prompts) */}
      <Pressable
        accessibilityRole="button"
        onPress={() => setDrilldown("busiest")}
        style={{
          backgroundColor: palette.limeBg,
          borderRadius: cardRadius,
          padding: cardPad,
          gap: 8,
          ...cardBorderStyle,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 14 }}>
          <View style={{ flexShrink: 1 }}>
            <Text
              style={{
                color: palette.limeFg,
                fontSize: bigNumSize,
                fontWeight: "800",
                letterSpacing: -1.5,
                lineHeight: bigNumSize * 1.04,
              }}
            >
              {data.totalPrompts > 0 ? formatHourLabel(busiestHour, locale) : "—"}
            </Text>
            <Text style={{ color: palette.limeMuted, fontSize: labelSize, fontWeight: "500", marginTop: 4 }}>
              {selectedHourHint !== null
                ? `${String(selectedHourHint).padStart(2, "0")}:00 · ${
                    data.hourlyPrompts[selectedHourHint] ?? 0
                  } ${t("promptsUnitShort")}`
                : t("busiestLabel")}
            </Text>
          </View>
          <HourlyBarChart
            hourly={data.hourlyPrompts}
            busiestHour={busiestHour}
            compact={compact}
            palette={palette}
            onSelectHour={setSelectedHourHint}
          />
        </View>
      </Pressable>

      {/* Row 3: Total Prompts + Longest Thread */}
      <View style={{ flexDirection: "row", gap: compact ? 10 : 12 }}>
        <Pressable
          accessibilityRole="button"
          onPress={() => setDrilldown("prompts")}
          style={{
            flex: compact ? 1 : 1.15,
            backgroundColor: palette.redBg,
            borderRadius: cardRadius,
            padding: cardPad,
            justifyContent: "center",
            ...cardBorderStyle,
          }}
        >
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            style={{
              color: palette.redFg,
              fontSize: bigNumSize,
              fontWeight: "800",
              letterSpacing: -1.5,
              lineHeight: bigNumSize * 1.04,
            }}
          >
            {data.totalPrompts.toLocaleString()}
          </Text>
          <Text style={{ color: palette.redMuted, fontSize: labelSize, fontWeight: "500", marginTop: 4 }}>
            {t("promptsLabel")}
          </Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          onPress={() => setDrilldown("thread")}
          style={{
            flex: 1,
            backgroundColor: palette.mintBg,
            borderRadius: cardRadius,
            padding: cardPad,
            justifyContent: "center",
            ...cardBorderStyle,
          }}
        >
          <Text
            style={{
              color: palette.mintFg,
              fontSize: bigNumSize,
              fontWeight: "800",
              letterSpacing: -1.5,
              lineHeight: bigNumSize * 1.04,
            }}
          >
            {data.longestThread.prompts.toLocaleString()}
          </Text>
          <Text style={{ color: palette.mintMuted, fontSize: labelSize, fontWeight: "500", marginTop: 4 }}>
            {t("threadLabel")}
          </Text>
        </Pressable>
      </View>

      {/* Row 4: Active Days + Heatmap (locked to prompts) */}
      <Pressable
        accessibilityRole="button"
        onPress={() => setDrilldown("days")}
        style={{
          backgroundColor: palette.creamBg,
          borderRadius: cardRadius,
          padding: cardPad,
          flexDirection: compact ? "column" : "row",
          alignItems: compact ? "flex-start" : "center",
          justifyContent: "space-between",
          gap: 14,
          ...cardBorderStyle,
        }}
      >
        <View>
          <Text
            style={{
              color: palette.creamFg,
              fontSize: bigNumSize,
              fontWeight: "800",
              letterSpacing: -1.5,
              lineHeight: bigNumSize * 1.04,
            }}
          >
            {data.activeDays}
          </Text>
          <Text style={{ color: palette.creamMuted, fontSize: labelSize, fontWeight: "500", marginTop: 4 }}>
            {selectedCellHint
              ? `${selectedCellHint.date} · ${selectedCellHint.prompts} ${t("promptsUnitShort")} · ${formatTokensCompact(selectedCellHint.tokens)}`
              : t("activeDaysLabel")}
          </Text>
        </View>

        <ScrollView
          ref={heatmapScroll}
          horizontal
          onContentSizeChange={() => heatmapScroll.current?.scrollToEnd({ animated: false })}
        >
          <ActivityHeatmap
            cells={data.heatmap}
            compact={compact}
            palette={palette}
            onSelectCell={(cell) => setSelectedCellDate(cell ? cell.date : null)}
          />
        </ScrollView>
      </Pressable>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: palette.canvasBg }}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{
          padding: compact ? 14 : 24,
          paddingBottom: compact ? 28 : 40,
          maxWidth: 1180,
          width: "100%",
          alignSelf: "center",
          gap: compact ? 12 : 16,
        }}
      >
        {/* Header & Controls */}
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <Text
              style={{
                color: palette.headerFg,
                fontSize: compact ? 22 : 28,
                fontWeight: "800",
                letterSpacing: -0.6,
              }}
            >
              {t("brandTitle")}
            </Text>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                paddingHorizontal: 9,
                paddingVertical: 4,
                borderRadius: 999,
                backgroundColor: palette.pillGroupBg,
              }}
            >
              <View style={{ width: 6, height: 6, borderRadius: 999, backgroundColor: "#22C55E" }} />
              <Text style={{ color: palette.headerMuted, fontSize: 11.5, fontWeight: "600" }}>
                {data.scope === "all" && data.includedHostLabels.length > 1
                  ? data.includedHostLabels.join(" + ")
                  : data.hostLabel}
              </Text>
            </View>
            <Text style={{ color: palette.headerMuted, fontSize: compact ? 13 : 15, fontWeight: "600" }}>
              {periodLabel}
            </Text>
            {query.isFetching ? (
              <Text style={{ color: palette.headerMuted, fontSize: 11 }}>…</Text>
            ) : null}
          </View>

          <View style={{ flexDirection: "row", flexWrap: "wrap", maxWidth: "100%", alignItems: "center", gap: 8 }}>
            {data.connectedOnlineHosts > 0 ? (
              <View
                style={{
                  flexDirection: "row",
                  padding: 3,
                  borderRadius: 10,
                  backgroundColor: palette.pillGroupBg,
                  gap: 2,
                }}
              >
                <PillButton
                  label={t("scopeLocal")}
                  active={scope === "local"}
                  onPress={() => updatePrefs({ scope: "local" })}
                  activeBg={palette.pillActiveBg}
                  activeFg={palette.pillActiveFg}
                  inactiveFg={palette.pillInactiveFg}
                />
                <PillButton
                  label={`${t("scopeAll")} (${data.connectedOnlineHosts + 1})`}
                  active={scope === "all"}
                  onPress={() => updatePrefs({ scope: "all" })}
                  activeBg={palette.pillActiveBg}
                  activeFg={palette.pillActiveFg}
                  inactiveFg={palette.pillInactiveFg}
                />
              </View>
            ) : null}

            <View
              style={{
                flexDirection: "row",
                maxWidth: "100%",
                flexWrap: "wrap",
                padding: 3,
                borderRadius: 10,
                backgroundColor: palette.pillGroupBg,
                gap: 2,
              }}
            >
              {([
                ["1d", t("range1d")],
                ["7d", t("range7d")],
                ["30d", t("range30d")],
                ["all", t("rangeAll")],
                ["custom", t("rangeCustom")],
              ] as const).map(([key, label]) => (
                <PillButton
                  key={key}
                  label={label}
                  active={key === "custom" ? !!custom : range === key}
                  onPress={() => key === "custom" ? setShowPicker(true) : updatePrefs({ range: key })}
                  activeBg={palette.pillActiveBg}
                  activeFg={palette.pillActiveFg}
                  inactiveFg={palette.pillInactiveFg}
                />
              ))}
            </View>

            {/* Monthly stepper */}
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                padding: 2,
                borderRadius: 10,
                backgroundColor: range === "month" ? palette.pillActiveBg : palette.pillGroupBg,
                gap: 2,
              }}
            >
              <Pressable
                accessibilityRole="button"
                onPress={() => handleStepMonth(-1)}
                style={{ paddingHorizontal: 6, paddingVertical: 4 }}
              >
                <Icon
                  name="ChevronLeft"
                  size={14}
                  color={range === "month" ? palette.pillActiveFg : palette.pillInactiveFg}
                />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => updatePrefs({ selectedMonth: displayedMonth, range: "month" })}
                style={{ paddingHorizontal: 4, paddingVertical: 4 }}
              >
                <Text
                  style={{
                    color: range === "month" ? palette.pillActiveFg : palette.pillInactiveFg,
                    fontSize: 12,
                    fontWeight: "600",
                  }}
                >
                  {displayedMonth}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => handleStepMonth(1)}
                style={{ paddingHorizontal: 6, paddingVertical: 4 }}
              >
                <Icon
                  name="ChevronRight"
                  size={14}
                  color={range === "month" ? palette.pillActiveFg : palette.pillInactiveFg}
                />
              </Pressable>
            </View>

            {/* Wrapped / System Theme toggle */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={visualStyle === "wrapped" ? t("themeSystem") : t("themeWrapped")}
              onPress={() =>
                updatePrefs({ visualStyle: visualStyle === "wrapped" ? "system" : "wrapped" })
              }
              style={{
                flexDirection: "row",
                alignItems: "center",
                paddingHorizontal: 9,
                paddingVertical: 6,
                borderRadius: 9,
                backgroundColor: palette.pillGroupBg,
              }}
            >
              <Icon name="Palette" size={14} color={palette.headerFg} />
            </Pressable>

            {/* Export PNG (Desktop / Web) */}
            {Platform.OS === "web" ? (
              <Pressable
                accessibilityRole="button"
                onPress={handleExport}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 9,
                  borderWidth: 1,
                  borderColor: palette.border,
                  backgroundColor: palette.pillGroupBg,
                }}
              >
                <Icon name="Download" size={13} color={palette.headerFg} />
                <Text style={{ color: palette.headerFg, fontSize: 12, fontWeight: "600" }}>
                  {t("exportBtn")}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        {/* ZONE 1: Classic 7-Card Bento Overview */}
        <View
          key={`overview:${viewKey}`}
          style={{
            flexDirection: compact ? "column" : "row",
            gap: compact ? 10 : 12,
            alignItems: "stretch",
          }}
        >
          {renderHeroCard()}
          {renderRightCards()}
        </View>

        {/* ZONES 2, 3, 4: Token Panorama + Models & Habits + 4 Independent Detail Cards */}
        <DeepInsightsSection
          key={viewKey}
          data={data}
          heroMetric={heroMetric}
          compact={compact}
          palette={palette}
          breakdownMode={breakdownMode}
          onBreakdownModeChange={(mode) => updatePrefs({ breakdownMode: mode })}
          tokenTrendGranularity={tokenTrendGranularity}
          onTokenTrendGranularityChange={(g) => updatePrefs({ tokenTrendGranularity: g })}
          onOpenAgent={openAgentHandler}
        />

        {data.totalPrompts === 0 && data.tokens.total === 0 ? (
          <Text
            style={{
              color: palette.headerMuted,
              fontSize: 13,
              textAlign: "center",
              paddingVertical: 8,
            }}
          >
            {t("emptyHint")}
          </Text>
        ) : null}
      </ScrollView>

      {showPicker ? (
        <DateRangePicker
          key={host.id}
          theme={theme}
          today={today}
          initial={custom}
          onClose={() => setShowPicker(false)}
          onApply={(dates) => {
            setShowPicker(false);
            updatePrefs({ range: dates });
          }}
        />
      ) : null}

      <DrilldownModal
        kind={drilldown}
        data={data}
        heroMetric={heroMetric}
        theme={theme}
        onClose={() => setDrilldown(null)}
        onOpenAgent={openAgentHandler}
      />
    </View>
  );
}
