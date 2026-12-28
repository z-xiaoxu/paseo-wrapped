import type { PluginHostProps } from "@getpaseo/plugin/client";

export type VisualStyle = "wrapped" | "system";

export const PROVIDER_ORDER = ["Claude", "Codex", "Gemini", "Pi", "Copilot", "OpenCode", "Other"] as const;

export const PROVIDER_COLORS: Record<string, string> = {
  Claude: "#F08754",
  Codex: "#EFECE2",
  Gemini: "#5B9BFF",
  Pi: "#93D869",
  Copilot: "#60A5FA",
  OpenCode: "#F472B6",
  Other: "#A78BFA",
};

export const PROVIDER_BAR_COLORS: Record<string, string> = {
  Claude: "#F08754",
  Codex: "#EC8034",
  Gemini: "#5B9BFF",
  Pi: "#65B843",
  Copilot: "#3B82F6",
  OpenCode: "#EC4899",
  Other: "#8B5CF6",
};

export function getProviderColor(provider: string): string {
  return PROVIDER_COLORS[provider] ?? "#A78BFA";
}

export function getProviderBarColor(provider: string): string {
  return PROVIDER_BAR_COLORS[provider] ?? "#8B5CF6";
}

export function orderProviders(counts: Record<string, number>): string[] {
  const known = new Set<string>(PROVIDER_ORDER);
  const out: string[] = [];
  for (const p of PROVIDER_ORDER) {
    if ((counts[p] ?? 0) > 0) out.push(p);
  }
  const extra = Object.keys(counts)
    .filter((k) => !known.has(k) && (counts[k] ?? 0) > 0)
    .sort();
  return [...out, ...extra];
}

export interface BentoPalette {
  canvasBg: string;
  headerFg: string;
  headerMuted: string;
  pillGroupBg: string;
  pillActiveBg: string;
  pillActiveFg: string;
  pillInactiveFg: string;
  border: string;

  heroBg: string;
  heroFg: string;
  heroMuted: string;
  heroAccent: string;

  blueBg: string;
  blueFg: string;
  blueMuted: string;

  pinkBg: string;
  pinkFg: string;
  pinkMuted: string;

  limeBg: string;
  limeFg: string;
  limeMuted: string;
  hourBarBg: string;
  hourBarPeakBg: string;

  redBg: string;
  redFg: string;
  redMuted: string;

  mintBg: string;
  mintFg: string;
  mintMuted: string;

  creamBg: string;
  creamFg: string;
  creamMuted: string;
  heatmapLevels: readonly [string, string, string, string, string];
  cardBorder: string;

  // Deep insights section
  insightBg: string;
  insightFg: string;
  insightMuted: string;
  insightSubBg: string;
  insightBorder: string;
  tokenCardBg: string;
  tokenCardFg: string;
  tokenCardMuted: string;
  cacheBadgeBg: string;
  cacheBadgeFg: string;
}

function isDarkHex(color: string): boolean {
  const m = /^#([0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return true;
  const r = Number.parseInt(m[1].slice(0, 2), 16);
  const g = Number.parseInt(m[1].slice(2, 4), 16);
  const b = Number.parseInt(m[1].slice(4, 6), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b < 128;
}

export function resolvePalette(
  style: VisualStyle,
  theme: PluginHostProps["theme"],
): BentoPalette {
  if (style === "wrapped") {
    return {
      canvasBg: "#F4F3EE",
      headerFg: "#121418",
      headerMuted: "#5F6368",
      pillGroupBg: "rgba(18, 20, 24, 0.07)",
      pillActiveBg: "#11151C",
      pillActiveFg: "#FFFFFF",
      pillInactiveFg: "#4B5058",
      border: "rgba(18, 20, 24, 0.12)",

      heroBg: "#11151C",
      heroFg: "#FFFFFF",
      heroMuted: "#A1A7B3",
      heroAccent: "#5B9BFF",

      blueBg: "#1446D2",
      blueFg: "#FFFFFF",
      blueMuted: "rgba(255, 255, 255, 0.86)",

      pinkBg: "#F9B4DB",
      pinkFg: "#2D0A1F",
      pinkMuted: "#52193A",

      limeBg: "#D9FA45",
      limeFg: "#141908",
      limeMuted: "#323C14",
      hourBarBg: "#232A12",
      hourBarPeakBg: "#4F2CE8",

      redBg: "#A81E09",
      redFg: "#FFFFFF",
      redMuted: "rgba(255, 255, 255, 0.86)",

      mintBg: "#CEF3E1",
      mintFg: "#0A291C",
      mintMuted: "#1C4A36",

      creamBg: "#FAF6EA",
      creamFg: "#1D1B16",
      creamMuted: "#5E584B",
      heatmapLevels: ["#E5E1D5", "#F7C582", "#EC8034", "#C94A18", "#7F2108"],
      cardBorder: "transparent",

      insightBg: "#FFFFFF",
      insightFg: "#121418",
      insightMuted: "#646972",
      insightSubBg: "#F3F2ED",
      insightBorder: "rgba(18, 20, 24, 0.08)",
      tokenCardBg: "#161A23",
      tokenCardFg: "#F9FAFB",
      tokenCardMuted: "#9CA3AF",
      cacheBadgeBg: "rgba(16, 185, 129, 0.14)",
      cacheBadgeFg: "#059669",
    };
  }

  const c = theme.colors;
  const isDark = isDarkHex(c.surface0);
  return {
    canvasBg: c.surface0,
    headerFg: c.foreground,
    headerMuted: c.foregroundMuted,
    pillGroupBg: isDark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.06)",
    pillActiveBg: c.foreground,
    pillActiveFg: c.surface0,
    pillInactiveFg: c.foregroundMuted,
    border: c.border,

    heroBg: c.surface1,
    heroFg: c.foreground,
    heroMuted: c.foregroundMuted,
    heroAccent: "#5B9BFF",

    blueBg: c.surface1,
    blueFg: isDark ? "#60A5FA" : "#1D4ED8",
    blueMuted: c.foregroundMuted,

    pinkBg: c.surface1,
    pinkFg: isDark ? "#F472B6" : "#BE185D",
    pinkMuted: c.foregroundMuted,

    limeBg: c.surface1,
    limeFg: isDark ? "#BEF264" : "#4D7C0F",
    limeMuted: c.foregroundMuted,
    hourBarBg: isDark ? "rgba(255,255,255,0.28)" : "#CBD5E1",
    hourBarPeakBg: isDark ? "#BEF264" : "#4D7C0F",

    redBg: c.surface1,
    redFg: isDark ? "#F87171" : "#B91C1C",
    redMuted: c.foregroundMuted,

    mintBg: c.surface1,
    mintFg: isDark ? "#34D399" : "#047857",
    mintMuted: c.foregroundMuted,

    creamBg: c.surface1,
    creamFg: isDark ? "#FBBF24" : "#B45309",
    creamMuted: c.foregroundMuted,
    heatmapLevels: isDark
      ? ["rgba(255,255,255,0.08)", "#9A4D1A", "#C96A24", "#EC8034", "#F7B267"]
      : ["#E5E7EB", "#F7C582", "#EC8034", "#C94A18", "#7F2108"],
    cardBorder: c.border,

    insightBg: c.surface1,
    insightFg: c.foreground,
    insightMuted: c.foregroundMuted,
    insightSubBg: c.surface2,
    insightBorder: c.border,
    tokenCardBg: c.surface1,
    tokenCardFg: c.foreground,
    tokenCardMuted: c.foregroundMuted,
    cacheBadgeBg: isDark ? "rgba(52, 211, 153, 0.16)" : "rgba(16, 185, 129, 0.14)",
    cacheBadgeFg: isDark ? "#34D399" : "#059669",
  };
}
