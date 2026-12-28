import { defineRpc, defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const WrappedRangeSchema = z.enum(["7d", "30d", "all", "month"]);
export type WrappedRange = z.infer<typeof WrappedRangeSchema>;

export const WrappedScopeSchema = z.enum(["local", "all"]);
export type WrappedScope = z.infer<typeof WrappedScopeSchema>;

export const WrappedMetricSchema = z.enum(["tokens", "prompts", "hours"]);
export type WrappedMetric = z.infer<typeof WrappedMetricSchema>;

export const MainModelMetricSchema = z.object({
  name: z.string(),
  agentLabel: z.string(),
  providerFamily: z.string(),
  days: z.number(),
  value: z.number(),
});

export const BucketEntrySchema = z.object({
  key: z.string(),
  label: z.string(),
  tokens: z.record(z.string(), z.number()),
  prompts: z.record(z.string(), z.number()),
  hours: z.record(z.string(), z.number()),
});

export const HeatmapCellSchema = z.object({
  date: z.string(),
  tokens: z.number(),
  prompts: z.number(),
  hours: z.number(),
});

export const TokenTrendGranularitySchema = z.enum(["day", "week", "month", "year"]);
export type TokenTrendGranularity = z.infer<typeof TokenTrendGranularitySchema>;

export const TopLimitSchema = z.union([
  z.literal(5),
  z.literal(10),
  z.literal(20),
  z.literal(50),
  z.literal(100),
]);
export type TopLimit = z.infer<typeof TopLimitSchema>;

export const DailyTrendEntrySchema = z.object({
  date: z.string(),
  label: z.string(),
  tokens: z.number(),
  prompts: z.number(),
  hours: z.number(),
});

export const TokenSummarySchema = z.object({
  total: z.number(),
  inputUncached: z.number(),
  cacheRead: z.number(),
  output: z.number(),
  reasoning: z.number(),
  cacheHitPct: z.number(),
  sources: z.array(z.string()),
  localOnlyInAllHosts: z.boolean(),
});

export const ModelRankEntrySchema = z.object({
  key: z.string(),
  name: z.string(),
  agentLabel: z.string(),
  providerFamily: z.string(),
  tokens: z.number(),
  cacheHitPct: z.number(),
  prompts: z.number(),
  hours: z.number(),
  sessions: z.number(),
  days: z.number(),
  pctTokens: z.number(),
  pctPrompts: z.number(),
  pctHours: z.number(),
});

export const AgentRankEntrySchema = z.object({
  agentLabel: z.string(),
  providerFamily: z.string(),
  tokens: z.number(),
  cacheHitPct: z.number(),
  prompts: z.number(),
  hours: z.number(),
  sessions: z.number(),
  days: z.number(),
  pctTokens: z.number(),
  pctPrompts: z.number(),
  pctHours: z.number(),
});

export const TopThreadEntrySchema = z.object({
  agentId: z.string(),
  serverId: z.string().nullable(),
  title: z.string(),
  model: z.string(),
  agentLabel: z.string(),
  hostLabel: z.string(),
  prompts: z.number(),
});

export const ProjectRankEntrySchema = z.object({
  name: z.string(),
  prompts: z.number(),
});

export const SkillRankEntrySchema = z.object({
  name: z.string(),
  calls: z.number(),
  sessions: z.number(),
});

export const ToolRankEntrySchema = z.object({
  name: z.string(),
  calls: z.number(),
});

export const WrappedStatsOutputSchema = z.object({
  hostLabel: z.string(),
  selfServerId: z.string().nullable(),
  connectedOnlineHosts: z.number(),
  includedHostLabels: z.array(z.string()),
  availableMonths: z.array(z.string()),
  activeMonth: z.string().nullable(),
  mainModel: z.object({
    tokens: MainModelMetricSchema,
    prompts: MainModelMetricSchema,
    hours: MainModelMetricSchema,
  }),
  providers: z.object({
    tokens: z.record(z.string(), z.number()),
    prompts: z.record(z.string(), z.number()),
    hours: z.record(z.string(), z.number()),
  }),
  buckets: z.array(BucketEntrySchema),
  peakConcurrent: z.object({
    count: z.number(),
    at: z.string().nullable(),
  }),
  peakDayHours: z.object({
    hours: z.number(),
    date: z.string().nullable(),
  }),
  busiestHour: z.object({
    tokens: z.number(),
    prompts: z.number(),
    hours: z.number(),
  }),
  hourly: z.object({
    tokens: z.array(z.number()),
    prompts: z.array(z.number()),
    hours: z.array(z.number()),
  }),
  totalPrompts: z.number(),
  totalHours: z.number(),
  totalAgents: z.number(),
  totalToolCalls: z.number(),
  totalSkillCalls: z.number(),
  longestThread: z.object({
    prompts: z.number(),
    agentId: z.string().nullable(),
    serverId: z.string().nullable(),
    title: z.string().nullable(),
    model: z.string().nullable(),
    agentLabel: z.string().nullable(),
    hostLabel: z.string().nullable(),
  }),
  activeDays: z.number(),
  currentStreak: z.number(),
  longestStreak: z.number(),
  heatmap: z.array(HeatmapCellSchema),
  tokens: TokenSummarySchema,
  dailyTrend: z.array(DailyTrendEntrySchema),
  tokenTrends: z.object({
    day: z.array(DailyTrendEntrySchema),
    week: z.array(DailyTrendEntrySchema),
    month: z.array(DailyTrendEntrySchema),
    year: z.array(DailyTrendEntrySchema),
  }),
  weekdays: z.object({
    tokens: z.array(z.number()),
    prompts: z.array(z.number()),
    hours: z.array(z.number()),
  }),
  modelsRank: z.array(ModelRankEntrySchema),
  agentsRank: z.array(AgentRankEntrySchema),
  topThreads: z.array(TopThreadEntrySchema),
  topProjects: z.array(ProjectRankEntrySchema),
  topSkills: z.array(SkillRankEntrySchema),
  topTools: z.array(ToolRankEntrySchema),
});

export type WrappedStatsOutput = z.infer<typeof WrappedStatsOutputSchema>;

export const BreakdownModeSchema = z.enum(["model_agent", "agent"]);
export type BreakdownMode = z.infer<typeof BreakdownModeSchema>;

export const WorkspaceToolTabSchema = z.enum(["workspaces", "skills", "tools"]);
export type WorkspaceToolTab = z.infer<typeof WorkspaceToolTabSchema>;

export const VisualStyleSchema = z.enum(["wrapped", "system"]);

export const WrappedPrefsSchema = z.object({
  visualStyle: VisualStyleSchema.default("wrapped"),
  scope: WrappedScopeSchema.default("local"),
  metric: WrappedMetricSchema.default("tokens"),
  range: WrappedRangeSchema.default("30d"),
  selectedMonth: z.string().nullable().default(null),
  breakdownMode: BreakdownModeSchema.default("model_agent"),
  workspaceToolTab: WorkspaceToolTabSchema.default("workspaces"),
  tokenTrendGranularity: TokenTrendGranularitySchema.default("day"),
  modelsTopLimit: TopLimitSchema.default(5),
  threadsTopLimit: TopLimitSchema.default(5),
  workspaceToolTopLimit: TopLimitSchema.default(5),
});
export type WrappedPrefs = z.infer<typeof WrappedPrefsSchema>;

export const wrappedPrefsSettings = defineSettings({
  id: "preferences",
  scope: "host",
  version: 1,
  schema: WrappedPrefsSchema,
});

export const getWrappedStatsRpc = defineRpc({
  name: "wrapped.get_stats",
  input: z.object({
    scope: WrappedScopeSchema,
    range: WrappedRangeSchema,
    month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
    timezoneOffsetMinutes: z.number().int(),
  }),
  output: WrappedStatsOutputSchema,
});
