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

const SKILL_PATH_RE = /[/\\]skills[/\\]([a-zA-Z0-9_.-]+)[/\\]SKILL\.md/g;
const DESTRUCTIVE_CMD_RE = /^\s*(rm|mv|cp|find|ls|chmod|chown|git)\b/i;
const WRITE_TOOL_NAMES = new Set([
  "write_file",
  "edit_file",
  "delete_file",
  "apply_patch",
  "replace_file_content",
  "multi_replace_file_content",
  "write",
  "edit",
  "multiedit",
]);

export function extractSkillNamesFromToolDetail(
  filePath: string | null | undefined,
  command: string | null | undefined,
  toolName?: string | null,
): string[] {
  if (toolName && WRITE_TOOL_NAMES.has(toolName.trim().toLowerCase())) {
    return [];
  }
  const found = new Set<string>();
  if (filePath && filePath.includes("SKILL.md")) {
    SKILL_PATH_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = SKILL_PATH_RE.exec(filePath)) !== null) {
      if (m[1]) found.add(m[1]);
    }
  }
  if (command && command.includes("SKILL.md") && !DESTRUCTIVE_CMD_RE.test(command)) {
    SKILL_PATH_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = SKILL_PATH_RE.exec(command)) !== null) {
      if (m[1]) found.add(m[1]);
    }
  }
  return Array.from(found);
}

const BUILTIN_TOOL_EXACT = new Set([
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

function weekMondayKey(shifted: Date): string {
  const dayOfWeek = (shifted.getUTCDay() + 6) % 7; // Mon = 0
  const monday = new Date(
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate() - dayOfWeek),
  );
  return formatDayKey(monday);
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
  for (const p of allPrompts) monthSet.add(formatMonthKey(toShiftedDate(p.tsMs, tz)));
  for (const tk of input.tokenEvents) monthSet.add(formatMonthKey(toShiftedDate(tk.tsMs, tz)));
  const currentMonth = formatMonthKey(toShiftedDate(nowMs, tz));
  monthSet.add(currentMonth);
  const availableMonths = Array.from(monthSet).sort();

  const activeMonth =
    input.range === "month"
      ? input.month && availableMonths.includes(input.month)
        ? input.month
        : availableMonths[availableMonths.length - 1] ?? currentMonth
      : null;

  // Align 7D / 30D strictly to local calendar day boundaries (today + 6 or 29 prior days)
  // so totals, active days, and daily trend bars agree 100%, and exclude future timestamps.
  const nowShifted = toShiftedDate(nowMs, tz);
  const localTodayStartUtcMs = Date.UTC(
    nowShifted.getUTCFullYear(),
    nowShifted.getUTCMonth(),
    nowShifted.getUTCDate(),
  );
  const localTodayStartMs = localTodayStartUtcMs + tz * 60_000;
  const cutoffMs =
    input.range === "7d"
      ? localTodayStartMs - 6 * 86_400_000
      : input.range === "30d"
        ? localTodayStartMs - 29 * 86_400_000
        : null;

  const inRange = (tsMs: number): boolean => {
    if (tsMs > nowMs + 60_000) return false;
    if (input.range === "month" && activeMonth) {
      return formatMonthKey(toShiftedDate(tsMs, tz)) === activeMonth;
    }
    if (cutoffMs !== null) return tsMs >= cutoffMs;
    return true;
  };

  const prompts = allPrompts.filter((p) => inRange(p.tsMs));
  const turns = allTurns.filter((t) => inRange(t.startMs));
  const tools = allTools.filter((tl) => inRange(tl.tsMs));
  const skills = allSkills.filter((sk) => inRange(sk.tsMs));
  const tokenEvents = input.tokenEvents.filter((tk) => inRange(tk.tsMs));

  // Active days and streaks are strictly derived from Paseo prompt activity to match UI labels.
  const distinctDays = new Set<string>();
  for (const p of prompts) distinctDays.add(formatDayKey(toShiftedDate(p.tsMs, tz)));
  const useDailyBuckets = input.range === "7d" || distinctDays.size <= 10;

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
  const provHours = new Map<string, number>();
  const provTokens = new Map<string, number>();

  const hourlyPrompts = new Array<number>(24).fill(0);
  const hourlyHours = new Array<number>(24).fill(0);
  const hourlyTokens = new Array<number>(24).fill(0);

  const weekdayPrompts = new Array<number>(7).fill(0);
  const weekdayHours = new Array<number>(7).fill(0);
  const weekdayTokens = new Array<number>(7).fill(0);

  const dayPrompts = new Map<string, number>();
  const dayTokens = new Map<string, number>();
  const projectPrompts = new Map<string, number>();
  const toolCalls = new Map<string, number>();

  const bucketsPrompts = new Map<string, Map<string, number>>();
  const bucketsHours = new Map<string, Map<string, number>>();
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

    const bKey = useDailyBuckets ? dayKey : weekMondayKey(sd);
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
    const hour = sd.getUTCHours();
    const dow = (sd.getUTCDay() + 6) % 7;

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
    hourlyTokens[hour] += total;
    weekdayTokens[dow] += total;
    dayTokens.set(dayKey, (dayTokens.get(dayKey) ?? 0) + total);

    const bKey = useDailyBuckets ? dayKey : weekMondayKey(sd);
    let bt = bucketsTokens.get(bKey);
    if (!bt) {
      bt = new Map();
      bucketsTokens.set(bKey, bt);
    }
    bt.set(tk.providerFamily, (bt.get(tk.providerFamily) ?? 0) + total);
  }

  // Turn durations & concurrency
  const byAgentIntervals = new Map<string, Array<{ startMs: number; endMs: number }>>();
  for (const t of turns) {
    let endMs = t.endMs;
    const rawDur = endMs - t.startMs;
    if (rawDur < 1000) endMs = t.startMs + 1000;
    else if (rawDur > 7_200_000) endMs = t.startMs + 7_200_000;

    const hrs = (endMs - t.startMs) / 3_600_000;
    const sd = toShiftedDate(t.startMs, tz);
    const dayKey = formatDayKey(sd);
    const dow = (sd.getUTCDay() + 6) % 7;

    const ma = getModelAcc(t.agentLabel, t.model, t.providerFamily);
    ma.hours += hrs;
    const aa = getAgentAcc(t.agentLabel, t.providerFamily);
    aa.hours += hrs;

    provHours.set(t.providerFamily, (provHours.get(t.providerFamily) ?? 0) + hrs);
    hourlyHours[sd.getUTCHours()] += hrs;
    weekdayHours[dow] += hrs;

    const bKey = useDailyBuckets ? dayKey : weekMondayKey(sd);
    let bh = bucketsHours.get(bKey);
    if (!bh) {
      bh = new Map();
      bucketsHours.set(bKey, bh);
    }
    bh.set(t.providerFamily, (bh.get(t.providerFamily) ?? 0) + hrs);

    let list = byAgentIntervals.get(t.agentKey);
    if (!list) {
      list = [];
      byAgentIntervals.set(t.agentKey, list);
    }
    list.push({ startMs: t.startMs, endMs });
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
      const secs = (m.endMs - m.startMs) / 1000;
      totalMergedSecs += secs;
      const dayKey = formatDayKey(toShiftedDate(m.startMs, tz));
      dailySecs.set(dayKey, (dailySecs.get(dayKey) ?? 0) + secs);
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

  // Streaks across all active days (prompts or tokens)
  const sortedActiveDays = Array.from(distinctDays).sort();
  let longestStreak = 0;
  let runStreak = 0;
  let prevUtcMs: number | null = null;
  for (const dk of sortedActiveDays) {
    const [yy, mm, dd] = dk.split("-").map(Number);
    const utcMs = Date.UTC(yy, mm - 1, dd);
    if (prevUtcMs !== null && utcMs - prevUtcMs === 86_400_000) {
      runStreak += 1;
    } else {
      runStreak = 1;
    }
    if (runStreak > longestStreak) longestStreak = runStreak;
    prevUtcMs = utcMs;
  }
  const todayShifted = toShiftedDate(nowMs, tz);
  const todayUtcMs = Date.UTC(
    todayShifted.getUTCFullYear(),
    todayShifted.getUTCMonth(),
    todayShifted.getUTCDate(),
  );
  const currentStreak =
    prevUtcMs !== null && todayUtcMs - prevUtcMs <= 86_400_000 ? runStreak : 0;

  // Buckets
  const allBucketKeys = Array.from(
    new Set([...bucketsPrompts.keys(), ...bucketsHours.keys(), ...bucketsTokens.keys()]),
  ).sort();

  const buckets = allBucketKeys.slice(-9).map((key) => {
    const pObj: Record<string, number> = {};
    const hObj: Record<string, number> = {};
    const tObj: Record<string, number> = {};
    const pm = bucketsPrompts.get(key);
    const hm = bucketsHours.get(key);
    const tm = bucketsTokens.get(key);
    if (pm) for (const [k, v] of pm.entries()) pObj[k] = v;
    if (hm) for (const [k, v] of hm.entries()) hObj[k] = Math.round(v * 100) / 100;
    if (tm) for (const [k, v] of tm.entries()) tObj[k] = v;
    return { key, label: formatShortDate(key), tokens: tObj, prompts: pObj, hours: hObj };
  });

  // Model + Agent Rankings
  const totalPrompts = prompts.length;
  const totalTokens = totUncached + totCacheRead + totOutput;
  const totalModelHours = Array.from(modelMap.values()).reduce((a, m) => a + m.hours, 0);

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
        pctHours: totalModelHours > 0 ? Math.round((m.hours * 1000) / totalModelHours) / 10 : 0,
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
        pctHours: totalModelHours > 0 ? Math.round((a.hours * 1000) / totalModelHours) / 10 : 0,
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

  // Busiest hours
  let busiestHourTokens = 0;
  let busiestHourPrompts = 0;
  let busiestHourHours = 0;
  for (let h = 1; h < 24; h++) {
    if (hourlyTokens[h] > hourlyTokens[busiestHourTokens]) busiestHourTokens = h;
    if (hourlyPrompts[h] > hourlyPrompts[busiestHourPrompts]) busiestHourPrompts = h;
    if (hourlyHours[h] > hourlyHours[busiestHourHours]) busiestHourHours = h;
  }

  // Anchor date for heatmap & 14-day daily trend
  let endAnchor = toShiftedDate(nowMs, tz);
  if (input.range === "month" && activeMonth) {
    const [yy, mm] = activeMonth.split("-").map(Number);
    const monthEnd = new Date(Date.UTC(yy, mm, 0));
    if (monthEnd.getTime() < endAnchor.getTime()) endAnchor = monthEnd;
  }
  const endDayUtc = new Date(
    Date.UTC(endAnchor.getUTCFullYear(), endAnchor.getUTCMonth(), endAnchor.getUTCDate()),
  );
  const endDow = (endDayUtc.getUTCDay() + 6) % 7;
  const startDayUtc = new Date(endDayUtc.getTime() - (endDow + 11 * 7) * 86_400_000);

  const heatmap: Array<{ date: string; tokens: number; prompts: number; hours: number }> = [];
  for (let ms = startDayUtc.getTime(); ms <= endDayUtc.getTime(); ms += 86_400_000) {
    const dk = formatDayKey(new Date(ms));
    heatmap.push({
      date: dk,
      tokens: dayTokens.get(dk) ?? 0,
      prompts: dayPrompts.get(dk) ?? 0,
      hours: Math.round(((dailySecs.get(dk) ?? 0) / 3600) * 100) / 100,
    });
  }

  const trendDays = input.range === "7d" ? 7 : 14;
  const dailyTrend: Array<{
    date: string;
    label: string;
    tokens: number;
    prompts: number;
    hours: number;
  }> = [];
  for (let i = trendDays - 1; i >= 0; i -= 1) {
    const dk = formatDayKey(new Date(endDayUtc.getTime() - i * 86_400_000));
    dailyTrend.push({
      date: dk,
      label: formatShortSlash(dk),
      tokens: dayTokens.get(dk) ?? 0,
      prompts: dayPrompts.get(dk) ?? 0,
      hours: Math.round(((dailySecs.get(dk) ?? 0) / 3600) * 100) / 100,
    });
  }

  // Multi-granularity Token trends across full history (week / month / year)
  const allWeekTokens = new Map<string, number>();
  const allWeekPrompts = new Map<string, number>();
  const allMonthTokens = new Map<string, number>();
  const allMonthPrompts = new Map<string, number>();
  const allYearTokens = new Map<string, number>();
  const allYearPrompts = new Map<string, number>();

  for (const tk of input.tokenEvents) {
    const total = tk.inputUncached + tk.cacheRead + tk.output;
    if (total <= 0) continue;
    const sd = toShiftedDate(tk.tsMs, tz);
    const wk = weekMondayKey(sd);
    const mk = formatMonthKey(sd);
    const yk = String(sd.getUTCFullYear());
    allWeekTokens.set(wk, (allWeekTokens.get(wk) ?? 0) + total);
    allMonthTokens.set(mk, (allMonthTokens.get(mk) ?? 0) + total);
    allYearTokens.set(yk, (allYearTokens.get(yk) ?? 0) + total);
  }
  for (const p of allPrompts) {
    const sd = toShiftedDate(p.tsMs, tz);
    const wk = weekMondayKey(sd);
    const mk = formatMonthKey(sd);
    const yk = String(sd.getUTCFullYear());
    allWeekPrompts.set(wk, (allWeekPrompts.get(wk) ?? 0) + 1);
    allMonthPrompts.set(mk, (allMonthPrompts.get(mk) ?? 0) + 1);
    allYearPrompts.set(yk, (allYearPrompts.get(yk) ?? 0) + 1);
  }

  // Last 12 weeks ending at endAnchor's week
  const endWeekMondayMs = endDayUtc.getTime() - endDow * 86_400_000;
  const weekTrend: typeof dailyTrend = [];
  for (let i = 11; i >= 0; i -= 1) {
    const wk = formatDayKey(new Date(endWeekMondayMs - i * 7 * 86_400_000));
    weekTrend.push({
      date: wk,
      label: formatShortSlash(wk),
      tokens: allWeekTokens.get(wk) ?? 0,
      prompts: allWeekPrompts.get(wk) ?? 0,
      hours: 0,
    });
  }
  // Trim leading all-zero weeks while keeping at least 6 weeks
  while (weekTrend.length > 6 && weekTrend[0].tokens === 0 && weekTrend[0].prompts === 0) {
    weekTrend.shift();
  }

  // Last 12 months ending at endAnchor's month
  const endY = endAnchor.getUTCFullYear();
  const endM = endAnchor.getUTCMonth(); // 0-indexed
  const monthTrend: typeof dailyTrend = [];
  for (let i = 11; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(endY, endM - i, 1));
    const mk = formatMonthKey(d);
    monthTrend.push({
      date: mk,
      label: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`.slice(2),
      tokens: allMonthTokens.get(mk) ?? 0,
      prompts: allMonthPrompts.get(mk) ?? 0,
      hours: 0,
    });
  }
  while (monthTrend.length > 6 && monthTrend[0].tokens === 0 && monthTrend[0].prompts === 0) {
    monthTrend.shift();
  }

  // All years with data (minimum current year)
  const yearKeys = Array.from(
    new Set([String(endY), ...allYearTokens.keys(), ...allYearPrompts.keys()]),
  ).sort();
  const yearTrend: typeof dailyTrend = yearKeys.map((yk) => ({
    date: yk,
    label: yk,
    tokens: allYearTokens.get(yk) ?? 0,
    prompts: allYearPrompts.get(yk) ?? 0,
    hours: 0,
  }));

  const mapToObj = (m: Map<string, number>, round2 = false) => {
    const out: Record<string, number> = {};
    for (const [k, v] of m.entries()) out[k] = round2 ? Math.round(v * 100) / 100 : v;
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
      hours: pickMain((m) => m.hours),
    },
    providers: {
      tokens: mapToObj(provTokens),
      prompts: mapToObj(provPrompts),
      hours: mapToObj(provHours, true),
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
    busiestHour: {
      tokens: busiestHourTokens,
      prompts: busiestHourPrompts,
      hours: busiestHourHours,
    },
    hourly: {
      tokens: hourlyTokens,
      prompts: hourlyPrompts,
      hours: hourlyHours.map((v) => Math.round(v * 100) / 100),
    },
    totalPrompts,
    totalHours: Math.round((totalMergedSecs / 3600) * 10) / 10,
    totalAgents: threadCounts.size,
    totalToolCalls: filteredToolCallsCount,
    totalSkillCalls: skills.length,
    longestThread,
    activeDays: distinctDays.size,
    currentStreak,
    longestStreak,
    heatmap,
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
    tokenTrends: {
      day: dailyTrend,
      week: weekTrend,
      month: monthTrend,
      year: yearTrend,
    },
    weekdays: {
      tokens: weekdayTokens,
      prompts: weekdayPrompts,
      hours: weekdayHours.map((v) => Math.round(v * 100) / 100),
    },
    modelsRank,
    agentsRank,
    topThreads,
    topProjects: Array.from(projectPrompts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 100)
      .map(([name, count]) => ({ name, prompts: count })),
    topSkills: Array.from(skillCalls.entries())
      .sort((a, b) => b[1].calls - a[1].calls)
      .slice(0, 100)
      .map(([name, info]) => ({ name, calls: info.calls, sessions: info.sessions.size })),
    topTools: Array.from(toolCalls.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 100)
      .map(([name, calls]) => ({ name, calls })),
  };
}
