import type { WrappedRange, WrappedScope, WrappedStatsOutput } from "../shared/stats";
import type { RawTokenEvent } from "./token-store";

export interface RawPromptEvent {
  tsMs: number;
  agentKey: string;
  agentId: string;
  serverId: string | null;
  hostLabel: string;
  title: string;
  agentLabel: string;
  providerFamily: string;
  model: string;
  project: string;
}

export interface RawTurnInterval {
  startMs: number;
  endMs: number;
  agentKey: string;
  agentLabel: string;
  providerFamily: string;
  model: string;
}

export interface RawToolEvent {
  tsMs: number;
  name: string;
  isMcp?: boolean;
}

export interface RawSkillEvent {
  tsMs: number;
  name: string;
  agentKey: string;
}

export interface HostRawData {
  serverId: string | null;
  hostLabel: string;
  prompts: RawPromptEvent[];
  turns: RawTurnInterval[];
  tools: RawToolEvent[];
  skills: RawSkillEvent[];
}

export const BUILTIN_TOOL_EXACT = new Set([
  "shell",
  "bash",
  "terminal",
  "exec",
  "exec_command",
  "run_command",
  "read_file",
  "view_file",
  "edit_file",
  "write_file",
  "delete_file",
  "apply_patch",
  "replace_file_content",
  "multi_replace_file_content",
  "list_dir",
  "glob",
  "grep",
  "grep_search",
  "find_by_name",
  "web_search",
  "search_web",
  "web_fetch",
  "fetch_url",
  "update_steps",
  "manage_task",
  "todo_write",
  "todowrite",
  "todoread",
  "agent_finished",
  "agent_message",
  "request_user_input_async",
  "ask_question",
  "sleep",
  "schedule",
  "heartbeat",
  "sub-agent",
  "subagent",
  "invoke_subagent",
  "send_message",
  "manage_subagents",
  "define_subagent",
  "run_workflow",
  "codemode",
  "cua_repl.js",
  "read",
  "write",
  "edit",
  "multiedit",
  "ls",
  "task",
]);

function isBuiltinGenericTool(name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed) return true;
  const low = trimmed.toLowerCase();
  if (BUILTIN_TOOL_EXACT.has(low)) return true;
  // Built-in command/schedule summaries like "run_command · ..." or "schedule · timer"
  if (
    low.startsWith("run_command ") ||
    low.startsWith("run_command·") ||
    low.startsWith("schedule ") ||
    low.startsWith("schedule·") ||
    low.startsWith("shell ") ||
    low.startsWith("bash ")
  ) {
    return true;
  }
  return false;
}

export function normalizeProviderFamily(provider: string | null | undefined): string {
  if (!provider) return "Other";
  const lower = provider.toLowerCase();
  if (lower === "dsh-pi") return "DSH";
  if (lower.includes("antigravity") || lower.includes("gemini")) return "Gemini";
  if (lower.includes("codex") || lower.includes("openai")) return "Codex";
  if (lower.includes("claude") || lower.includes("anthropic")) return "Claude";
  if (lower === "pi" || lower.includes("omp") || lower.includes("oh-my-pi")) return "Pi";
  if (lower.includes("copilot")) return "Copilot";
  if (lower.includes("opencode")) return "OpenCode";
  return provider.charAt(0).toUpperCase() + provider.slice(1);
}

export function normalizeAgentLabel(provider: string | null | undefined): string {
  if (!provider) return "Other";
  const lower = provider.toLowerCase();
  if (lower === "dsh-pi") return "DSH";
  if (lower.includes("antigravity")) return "Antigravity";
  if (lower.includes("codex")) return "Codex";
  if (lower.includes("claude")) return "Claude Code";
  if (lower === "pi") return "Pi";
  if (lower.includes("omp") || lower.includes("oh-my-pi")) return "Oh My Pi";
  if (lower.includes("copilot")) return "Copilot";
  if (lower.includes("opencode")) return "OpenCode";
  if (lower.includes("gemini")) return "Gemini CLI";
  return provider.charAt(0).toUpperCase() + provider.slice(1);
}

const KNOWN_MODELS: Record<string, string> = {
  "gemini-4-neon": "Gemini 4 Neon",
  "gemini-4-carbon": "Gemini 4 Carbon",
  "gemini-4-helium": "Gemini 4 Helium",
  "gemini-4-hydrogen": "Gemini 4 Hydrogen",
  "gemini-2.5-pro": "Gemini 2.5 Pro",
  "gemini-2.5-flash": "Gemini 2.5 Flash",
  "gpt-6.3-astra": "GPT-6.3 Astra",
  "gpt-6.2-sol": "GPT-6.2 Sol",
  "gpt-6.2-astra": "GPT-6.2 Astra",
  "gpt-5.4": "GPT-5.4",
  "gpt-5.3-codex": "GPT-5.3 Codex",
  "doubao-gpt-6.2-sol": "Doubao GPT-6.2 Sol",
  "doubao-deepseek-v4.1-flash": "DeepSeek V4.1 Flash",
};

export function prettifyModelName(rawModel: string | null | undefined, providerFamily: string): string {
  if (!rawModel || !rawModel.trim()) return providerFamily;
  let trimmed = rawModel.trim().split("/").pop() ?? rawModel.trim();
  let low = trimmed.toLowerCase();
  for (const suf of ["-xhigh", "-high", "-medium", "-low"]) {
    if (low.endsWith(suf)) {
      low = low.slice(0, -suf.length);
      trimmed = trimmed.slice(0, -suf.length);
      break;
    }
  }
  const known = KNOWN_MODELS[low];
  if (known) return known;
  return trimmed
    .replace(/[_-]+/g, " ")
    .replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .replace(/\bGpt\b/g, "GPT")
    .replace(/\bDeepseek\b/g, "DeepSeek");
}

function toShiftedDate(tsMs: number, tzOffsetMinutes: number): Date {
  return new Date(tsMs - tzOffsetMinutes * 60_000);
}

const DAY_MS = 86_400_000;

// Calendar arithmetic uses UTC midnights for the client's day labels. Apply the
// client's offset once when comparing those boundaries with real timestamps.
function calendarDays(range: WrappedRange, month: string, today: number) {
  if (typeof range === "object") {
    return { start: Date.parse(range.start), end: Math.min(today, Date.parse(range.end)) };
  }
  if (range === "all") return { start: -Infinity, end: today };
  if (range === "month") {
    const [year, m] = month.split("-").map(Number);
    return { start: Date.UTC(year, m - 1, 1), end: Math.min(today, Date.UTC(year, m, 0)) };
  }
  const days = { "1d": 1, "7d": 7, "30d": 30 }[range];
  return { start: today - (days - 1) * DAY_MS, end: today };
}

function formatDayKey(shifted: Date): string {
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatMonthKey(shifted: Date): string {
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatShortDate(dayKey: string): string {
  const parts = dayKey.split("-");
  const m = Number(parts[1]) - 1;
  const d = Number(parts[2]);
  return `${SHORT_MONTHS[m] ?? parts[1]} ${d}`;
}

function formatShortSlash(dayKey: string): string {
  const parts = dayKey.split("-");
  return `${parts[1]}/${parts[2]}`;
}

function formatDateTimeShort(shifted: Date): string {
  const mon = SHORT_MONTHS[shifted.getUTCMonth()] ?? "";
  const day = shifted.getUTCDate();
  const hh = String(shifted.getUTCHours()).padStart(2, "0");
  const mm = String(shifted.getUTCMinutes()).padStart(2, "0");
  return `${mon} ${day} ${hh}:${mm}`;
}

function weekStartKey(shifted: Date, firstDay: number): string {
  const dayOfWeek = (shifted.getUTCDay() + 6) % 7; // Mon = 0
  const monday = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate() - dayOfWeek);
  return formatDayKey(new Date(Math.max(monday, firstDay)));
}

function buildTrends(
  start: number,
  end: number,
  tokens: Map<string, number>,
  prompts: Map<string, number>,
): WrappedStatsOutput["tokenTrends"] {
  const trends: WrappedStatsOutput["tokenTrends"] = { day: [], week: [], month: [], year: [] };
  for (let ms = start; ms <= end; ms += DAY_MS) {
    const day = new Date(ms);
    const key = formatDayKey(day);
    const dayTokens = tokens.get(key) ?? 0;
    const dayPrompts = prompts.get(key) ?? 0;
    const week = weekStartKey(day, start);
    const month = key.slice(0, 7);
    const year = key.slice(0, 4);
    add(trends.day, key, formatShortSlash(key));
    add(trends.week, week, formatShortSlash(week));
    add(trends.month, month, month.slice(2));
    add(trends.year, year, year);

    function add(series: typeof trends.day, date: string, label: string) {
      const last = series.at(-1);
      if (last && last.date === date) {
        last.tokens += dayTokens;
        last.prompts += dayPrompts;
      } else {
        series.push({ date, label, tokens: dayTokens, prompts: dayPrompts });
      }
    }
  }
  return trends;
}

interface ModelAcc {
  key: string;
  name: string;
  agentLabel: string;
  providerFamily: string;
  prompts: number;
  hours: number;
  uncached: number;
  cacheRead: number;
  output: number;
  days: Set<string>;
  sessions: Set<string>;
}

interface AgentAcc {
  agentLabel: string;
  providerFamily: string;
  prompts: number;
  hours: number;
  uncached: number;
  cacheRead: number;
  output: number;
  days: Set<string>;
  sessions: Set<string>;
}

export function aggregateWrappedStats(input: {
  datasets: HostRawData[];
  tokenEvents: RawTokenEvent[];
  tokenSources: string[];
  tokenHostCount: number;
  totalHostCount: number;
  scope: WrappedScope;
  range: WrappedRange;
  month?: string;
  timezoneOffsetMinutes: number;
  hostLabel: string;
  selfServerId: string | null;
  connectedOnlineHosts: number;
  nowMs?: number;
}): WrappedStatsOutput {
  const nowMs = input.nowMs ?? Date.now();
  const tz = input.timezoneOffsetMinutes;

  const allPrompts: RawPromptEvent[] = [];
  const allTurns: RawTurnInterval[] = [];
  const allTools: RawToolEvent[] = [];
  const allSkills: RawSkillEvent[] = [];
  const includedHostLabels: string[] = [];

  for (const ds of input.datasets) {
    includedHostLabels.push(ds.hostLabel);
    for (const p of ds.prompts) allPrompts.push(p);
    for (const t of ds.turns) allTurns.push(t);
    for (const tl of ds.tools) allTools.push(tl);
    for (const sk of ds.skills) allSkills.push(sk);
  }

  const monthSet = new Set<string>();
  let firstEvent = nowMs;
  const recordDate = (tsMs: number) => {
    if (tsMs > nowMs) return;
    firstEvent = Math.min(firstEvent, tsMs);
    monthSet.add(formatMonthKey(toShiftedDate(tsMs, tz)));
  };
  for (const p of allPrompts) recordDate(p.tsMs);
  for (const tk of input.tokenEvents) recordDate(tk.tsMs);
  const nowShifted = toShiftedDate(nowMs, tz);
  const currentMonth = formatMonthKey(nowShifted);
  monthSet.add(currentMonth);
  const availableMonths = Array.from(monthSet).sort();
  const month = input.month && monthSet.has(input.month) ? input.month : currentMonth;
  const activeMonth = input.range === "month" ? month : null;

  const today = Date.parse(formatDayKey(nowShifted));
  const days = calendarDays(input.range, month, today);
  const offsetMs = tz * 60_000;
  const startMs = days.start + offsetMs;
  const endExclusive = Math.min(days.end + DAY_MS + offsetMs, nowMs + 1);
  const inRange = (tsMs: number) => tsMs >= startMs && tsMs < endExclusive;
  const prompts = allPrompts.filter((p) => inRange(p.tsMs));
  const tools = allTools.filter((tl) => inRange(tl.tsMs));
  const skills = allSkills.filter((sk) => inRange(sk.tsMs));
  const tokenEvents = input.tokenEvents.filter((tk) => inRange(tk.tsMs));

  // Only the overview needs coarser buckets. Cover the whole period in one card.
  const chartStart = input.range === "all"
    ? Date.parse(formatDayKey(toShiftedDate(firstEvent, tz)))
    : days.start;
  const span = (days.end - chartStart) / DAY_MS + 1;
  const slotLabel = (slot: number) => String(slot * 3).padStart(2, "0") + ":00";
  const bucketKey = (sd: Date, day: string) => {
    if (span === 1) return slotLabel(Math.floor(sd.getUTCHours() / 3));
    if (span <= 9) return day;
    if (span <= 56) return weekStartKey(sd, chartStart);
    if (span <= 240) return day.slice(0, 7);
    return day.slice(0, 4);
  };

  const modelMap = new Map<string, ModelAcc>();
  const agentMap = new Map<string, AgentAcc>();

  const getModelAcc = (agentLabel: string, model: string, providerFamily: string): ModelAcc => {
    const key = `${agentLabel}::${model}`;
    let acc = modelMap.get(key);
    if (!acc) {
      acc = {
        key,
        name: model,
        agentLabel,
        providerFamily,
        prompts: 0,
        hours: 0,
        uncached: 0,
        cacheRead: 0,
        output: 0,
        days: new Set(),
        sessions: new Set(),
      };
      modelMap.set(key, acc);
    }
    return acc;
  };

  const getAgentAcc = (agentLabel: string, providerFamily: string): AgentAcc => {
    let acc = agentMap.get(agentLabel);
    if (!acc) {
      acc = {
        agentLabel,
        providerFamily,
        prompts: 0,
        hours: 0,
        uncached: 0,
        cacheRead: 0,
        output: 0,
        days: new Set(),
        sessions: new Set(),
      };
      agentMap.set(agentLabel, acc);
    }
    return acc;
  };

  const provPrompts = new Map<string, number>();
  const provTokens = new Map<string, number>();

  const hourlyPrompts = new Array<number>(24).fill(0);
  const weekdayPrompts = new Array<number>(7).fill(0);

  const dayPrompts = new Map<string, number>();
  const dayTokens = new Map<string, number>();
  const projectPrompts = new Map<string, number>();
  const toolCalls = new Map<string, number>();

  const bucketsPrompts = new Map<string, Map<string, number>>();
  const bucketsTokens = new Map<string, Map<string, number>>();

  const threadCounts = new Map<
    string,
    {
      count: number;
      agentId: string;
      serverId: string | null;
      title: string;
      model: string;
      agentLabel: string;
      hostLabel: string;
    }
  >();

  for (const p of prompts) {
    const sd = toShiftedDate(p.tsMs, tz);
    const dayKey = formatDayKey(sd);
    const hour = sd.getUTCHours();
    const dow = (sd.getUTCDay() + 6) % 7;

    const ma = getModelAcc(p.agentLabel, p.model, p.providerFamily);
    ma.prompts += 1;
    ma.days.add(dayKey);
    ma.sessions.add(p.agentKey);

    const aa = getAgentAcc(p.agentLabel, p.providerFamily);
    aa.prompts += 1;
    aa.days.add(dayKey);
    aa.sessions.add(p.agentKey);

    provPrompts.set(p.providerFamily, (provPrompts.get(p.providerFamily) ?? 0) + 1);
    hourlyPrompts[hour] += 1;
    weekdayPrompts[dow] += 1;
    dayPrompts.set(dayKey, (dayPrompts.get(dayKey) ?? 0) + 1);
    projectPrompts.set(p.project, (projectPrompts.get(p.project) ?? 0) + 1);

    const bKey = bucketKey(sd, dayKey);
    let bm = bucketsPrompts.get(bKey);
    if (!bm) {
      bm = new Map();
      bucketsPrompts.set(bKey, bm);
    }
    bm.set(p.providerFamily, (bm.get(p.providerFamily) ?? 0) + 1);

    const tc = threadCounts.get(p.agentKey);
    if (tc) {
      tc.count += 1;
      tc.model = p.model;
      tc.agentLabel = p.agentLabel;
    } else {
      threadCounts.set(p.agentKey, {
        count: 1,
        agentId: p.agentId,
        serverId: p.serverId,
        title: p.title,
        model: p.model,
        agentLabel: p.agentLabel,
        hostLabel: p.hostLabel,
      });
    }
  }

  let filteredToolCallsCount = 0;
  for (const tl of tools) {
    if (!tl.isMcp && isBuiltinGenericTool(tl.name)) continue;
    filteredToolCallsCount += 1;
    toolCalls.set(tl.name, (toolCalls.get(tl.name) ?? 0) + 1);
  }

  const skillCalls = new Map<string, { calls: number; sessions: Set<string> }>();
  for (const sk of skills) {
    let entry = skillCalls.get(sk.name);
    if (!entry) {
      entry = { calls: 0, sessions: new Set() };
      skillCalls.set(sk.name, entry);
    }
    entry.calls += 1;
    entry.sessions.add(sk.agentKey);
  }

  let totUncached = 0;
  let totCacheRead = 0;
  let totOutput = 0;
  let totReasoning = 0;

  for (const tk of tokenEvents) {
    const total = tk.inputUncached + tk.cacheRead + tk.output;
    if (total <= 0) continue;

    totUncached += tk.inputUncached;
    totCacheRead += tk.cacheRead;
    totOutput += tk.output;
    totReasoning += tk.reasoning;

    const sd = toShiftedDate(tk.tsMs, tz);
    const dayKey = formatDayKey(sd);

    const ma = getModelAcc(tk.agentLabel, tk.model, tk.providerFamily);
    ma.uncached += tk.inputUncached;
    ma.cacheRead += tk.cacheRead;
    ma.output += tk.output;
    ma.days.add(dayKey);

    const aa = getAgentAcc(tk.agentLabel, tk.providerFamily);
    aa.uncached += tk.inputUncached;
    aa.cacheRead += tk.cacheRead;
    aa.output += tk.output;
    aa.days.add(dayKey);

    provTokens.set(tk.providerFamily, (provTokens.get(tk.providerFamily) ?? 0) + total);
    dayTokens.set(dayKey, (dayTokens.get(dayKey) ?? 0) + total);

    const bKey = bucketKey(sd, dayKey);
    let bt = bucketsTokens.get(bKey);
    if (!bt) {
      bt = new Map();
      bucketsTokens.set(bKey, bt);
    }
    bt.set(tk.providerFamily, (bt.get(tk.providerFamily) ?? 0) + total);
  }

  // Turn durations & concurrency
  const byAgentIntervals = new Map<string, Array<{ startMs: number; endMs: number }>>();
  for (const t of allTurns) {
    // Keep the existing 1s–2h duration rule, then count only the overlap.
    const duration = Math.min(7_200_000, Math.max(1000, t.endMs - t.startMs));
    const from = Math.max(t.startMs, startMs);
    const endMs = Math.min(t.startMs + duration, endExclusive);
    if (from >= endMs) continue;
    const hrs = (endMs - from) / 3_600_000;

    const ma = getModelAcc(t.agentLabel, t.model, t.providerFamily);
    ma.hours += hrs;
    const aa = getAgentAcc(t.agentLabel, t.providerFamily);
    aa.hours += hrs;

    let list = byAgentIntervals.get(t.agentKey);
    if (!list) {
      list = [];
      byAgentIntervals.set(t.agentKey, list);
    }
    list.push({ startMs: from, endMs });
  }

  const sweepEvents: Array<{ ts: number; delta: number }> = [];
  const dailySecs = new Map<string, number>();
  let totalMergedSecs = 0;

  for (const ivs of byAgentIntervals.values()) {
    ivs.sort((a, b) => a.startMs - b.startMs);
    const merged: Array<{ startMs: number; endMs: number }> = [];
    for (const iv of ivs) {
      const last = merged[merged.length - 1];
      if (last && iv.startMs <= last.endMs) {
        if (iv.endMs > last.endMs) last.endMs = iv.endMs;
      } else {
        merged.push({ startMs: iv.startMs, endMs: iv.endMs });
      }
    }
    for (const m of merged) {
      sweepEvents.push({ ts: m.startMs, delta: 1 });
      sweepEvents.push({ ts: m.endMs, delta: -1 });
      totalMergedSecs += (m.endMs - m.startMs) / 1000;
      let cursor = m.startMs - offsetMs;
      const end = m.endMs - offsetMs;
      while (cursor < end) {
        const next = Math.min(end, (Math.floor(cursor / DAY_MS) + 1) * DAY_MS);
        const dayKey = formatDayKey(new Date(cursor));
        dailySecs.set(dayKey, (dailySecs.get(dayKey) ?? 0) + (next - cursor) / 1000);
        cursor = next;
      }
    }
  }

  sweepEvents.sort((a, b) => (a.ts !== b.ts ? a.ts - b.ts : a.delta - b.delta));
  let curConc = 0;
  let peakConc = 0;
  let peakConcTs: number | null = null;
  for (const ev of sweepEvents) {
    curConc += ev.delta;
    if (curConc > peakConc) {
      peakConc = curConc;
      peakConcTs = ev.ts;
    }
  }

  let peakDaySec = 0;
  let peakDayDate: string | null = null;
  for (const [d, sec] of dailySecs.entries()) {
    if (sec > peakDaySec) {
      peakDaySec = sec;
      peakDayDate = d;
    }
  }

  // Streaks reflect prompt activity as of the last selected day.
  const sortedActiveDays = Array.from(dayPrompts.keys()).sort();
  let longestStreak = 0;
  let runStreak = 0;
  let prevUtcMs: number | null = null;
  for (const dk of sortedActiveDays) {
    const utcMs = Date.parse(dk);
    if (prevUtcMs !== null && utcMs - prevUtcMs === DAY_MS) {
      runStreak += 1;
    } else {
      runStreak = 1;
    }
    if (runStreak > longestStreak) longestStreak = runStreak;
    prevUtcMs = utcMs;
  }
  const currentStreak =
    prevUtcMs !== null && days.end - prevUtcMs <= DAY_MS ? runStreak : 0;

  // Buckets
  const allBucketKeys = span === 1
    ? Array.from({ length: 8 }, (_, slot) => slotLabel(slot))
    : Array.from(new Set([...bucketsPrompts.keys(), ...bucketsTokens.keys()])).sort();

  const buckets = allBucketKeys.map((key) => {
    const pObj: Record<string, number> = {};
    const tObj: Record<string, number> = {};
    const pm = bucketsPrompts.get(key);
    const tm = bucketsTokens.get(key);
    if (pm) for (const [k, v] of pm.entries()) pObj[k] = v;
    if (tm) for (const [k, v] of tm.entries()) tObj[k] = v;
    const label = key.length === 10 ? formatShortDate(key) : key.length === 7 ? key.slice(2) : key;
    return { key, label, tokens: tObj, prompts: pObj };
  });

  // Model + Agent Rankings
  const totalPrompts = prompts.length;
  const totalTokens = totUncached + totCacheRead + totOutput;

  const allModelsRank = Array.from(modelMap.values())
    .map((m) => {
      const mTokens = m.uncached + m.cacheRead + m.output;
      const inTotal = m.uncached + m.cacheRead;
      const cacheHitPct = inTotal > 0 ? Math.round((m.cacheRead * 1000) / inTotal) / 10 : 0;
      return {
        key: m.key,
        name: m.name,
        agentLabel: m.agentLabel,
        providerFamily: m.providerFamily,
        tokens: mTokens,
        cacheHitPct,
        prompts: m.prompts,
        hours: Math.round(m.hours * 10) / 10,
        sessions: m.sessions.size,
        days: m.days.size,
        pctTokens: totalTokens > 0 ? Math.round((mTokens * 1000) / totalTokens) / 10 : 0,
        pctPrompts: totalPrompts > 0 ? Math.round((m.prompts * 1000) / totalPrompts) / 10 : 0,
      };
    })
    .sort((a, b) => b.tokens - a.tokens || b.prompts - a.prompts || b.hours - a.hours);

  const modelsRank = allModelsRank.slice(0, 100);

  const agentsRank = Array.from(agentMap.values())
    .map((a) => {
      const aTokens = a.uncached + a.cacheRead + a.output;
      const inTotal = a.uncached + a.cacheRead;
      const cacheHitPct = inTotal > 0 ? Math.round((a.cacheRead * 1000) / inTotal) / 10 : 0;
      return {
        agentLabel: a.agentLabel,
        providerFamily: a.providerFamily,
        tokens: aTokens,
        cacheHitPct,
        prompts: a.prompts,
        hours: Math.round(a.hours * 10) / 10,
        sessions: a.sessions.size,
        days: a.days.size,
        pctTokens: totalTokens > 0 ? Math.round((aTokens * 1000) / totalTokens) / 10 : 0,
        pctPrompts: totalPrompts > 0 ? Math.round((a.prompts * 1000) / totalPrompts) / 10 : 0,
      };
    })
    .sort((a, b) => b.tokens - a.tokens || b.prompts - a.prompts || b.hours - a.hours);

  const pickMain = (getter: (m: (typeof allModelsRank)[number]) => number) => {
    let best: (typeof allModelsRank)[number] | null = null;
    let bestVal = 0;
    for (const m of allModelsRank) {
      const v = getter(m);
      if (v > bestVal) {
        bestVal = v;
        best = m;
      }
    }
    if (!best) {
      return { name: "—", agentLabel: "", providerFamily: "Other", days: 0, value: 0 };
    }
    return {
      name: best.name,
      agentLabel: best.agentLabel,
      providerFamily: best.providerFamily,
      days: best.days,
      value: bestVal,
    };
  };

  // Top threads (up to 100 for Top 5/10/20/50/100 + pagination)
  const topThreads = Array.from(threadCounts.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 100)
    .map((tc) => ({
      agentId: tc.agentId,
      serverId: tc.serverId,
      title: tc.title,
      model: tc.model,
      agentLabel: tc.agentLabel,
      hostLabel: tc.hostLabel,
      prompts: tc.count,
    }));

  const firstThread = topThreads[0];
  const longestThread = firstThread
    ? {
        prompts: firstThread.prompts,
        agentId: firstThread.agentId,
        serverId: firstThread.serverId,
        title: firstThread.title,
        model: firstThread.model,
        agentLabel: firstThread.agentLabel,
        hostLabel: firstThread.hostLabel,
      }
    : {
        prompts: 0,
        agentId: null,
        serverId: null,
        title: null,
        model: null,
        agentLabel: null,
        hostLabel: null,
      };

  // Busiest hour (prompts)
  let busiestHour = 0;
  for (let h = 1; h < 24; h++) {
    if (hourlyPrompts[h] > hourlyPrompts[busiestHour]) busiestHour = h;
  }

  const tokenTrends = buildTrends(chartStart, days.end, dayTokens, dayPrompts);

  const mapToObj = (m: Map<string, number>) => {
    const out: Record<string, number> = {};
    for (const [k, v] of m.entries()) out[k] = v;
    return out;
  };

  const totalInputAll = totUncached + totCacheRead;
  const cacheHitPct =
    totalInputAll > 0 ? Math.round((totCacheRead * 1000) / totalInputAll) / 10 : 0;

  return {
    scope: input.scope,
    hostLabel: input.hostLabel,
    selfServerId: input.selfServerId,
    connectedOnlineHosts: input.connectedOnlineHosts,
    includedHostLabels,
    availableMonths,
    activeMonth,
    mainModel: {
      tokens: pickMain((m) => m.tokens),
      prompts: pickMain((m) => m.prompts),
    },
    providers: {
      tokens: mapToObj(provTokens),
      prompts: mapToObj(provPrompts),
    },
    buckets,
    peakConcurrent: {
      count: peakConc,
      at: peakConcTs !== null ? formatDateTimeShort(toShiftedDate(peakConcTs, tz)) : null,
    },
    peakDayHours: {
      hours: Math.round((peakDaySec / 3600) * 10) / 10,
      date: peakDayDate,
    },
    busiestHour,
    hourlyPrompts,
    weekdayPrompts,
    totalPrompts,
    totalHours: Math.round((totalMergedSecs / 3600) * 10) / 10,
    totalAgents: threadCounts.size,
    totalToolCalls: filteredToolCallsCount,
    totalSkillCalls: skills.length,
    longestThread,
    activeDays: dayPrompts.size,
    currentStreak,
    longestStreak,
    heatmap: tokenTrends.day,
    tokens: {
      total: totalTokens,
      inputUncached: totUncached,
      cacheRead: totCacheRead,
      output: totOutput,
      reasoning: totReasoning,
      cacheHitPct,
      sources: input.tokenSources,
      tokenHostCount: Math.min(input.tokenHostCount, input.totalHostCount),
      totalHostCount: input.totalHostCount,
      localOnlyInAllHosts: input.scope === "all" && input.tokenHostCount < input.totalHostCount,
    },
    tokenTrends,
    modelsRank,
    agentsRank,
    topThreads,
    topProjects: Array.from(projectPrompts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 100)
      .map(([name, count]) => ({ name, prompts: count })),
    topSkills: Array.from(skillCalls.entries())
      .sort((a, b) => b[1].calls - a[1].calls)
      .map(([name, info]) => ({ name, calls: info.calls, sessions: info.sessions.size })),
    topTools: Array.from(toolCalls.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 100)
      .map(([name, calls]) => ({ name, calls })),
  };
}
