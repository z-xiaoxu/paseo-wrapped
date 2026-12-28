import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizeProviderFamily, prettifyModelName } from "./aggregator";

export interface RawTokenEvent {
  tsMs: number;
  agentLabel: string;
  providerFamily: string;
  model: string;
  inputUncached: number;
  cacheRead: number;
  output: number;
  reasoning: number;
}

interface ParsedFileCache {
  mtimeMs: number;
  size: number;
  events: RawTokenEvent[];
}

const fileCache = new Map<string, ParsedFileCache>();

function collectFilesRecursive(dir: string, suffix: string, out: string[], maxDepth = 5): void {
  if (maxDepth < 0 || !fs.existsSync(dir)) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectFilesRecursive(full, suffix, out, maxDepth - 1);
    } else if (entry.isFile() && entry.name.endsWith(suffix)) {
      out.push(full);
    }
  }
}

function withFileCache(filePath: string, parser: (content: string) => RawTokenEvent[]): RawTokenEvent[] {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch {
    fileCache.delete(filePath);
    return [];
  }
  const hit = fileCache.get(filePath);
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) {
    return hit.events;
  }
  let content: string;
  try {
    content = fs.readFileSync(filePath, "utf8");
  } catch {
    return [];
  }
  const events = parser(content);
  fileCache.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, events });
  return events;
}

function parseAntigravityTranscript(content: string): RawTokenEvent[] {
  const events: RawTokenEvent[] = [];
  for (const line of content.split("\n")) {
    if (!line || !line.includes("input_tokens")) continue;
    try {
      const obj = JSON.parse(line) as {
        created_at?: string;
        model?: string;
        input_tokens?: number;
        cache_read_tokens?: number;
        output_tokens?: number;
      };
      if (typeof obj.input_tokens !== "number" && typeof obj.output_tokens !== "number") continue;
      if (!obj.created_at) continue;
      const tsMs = Date.parse(obj.created_at);
      if (!Number.isFinite(tsMs)) continue;

      // In Antigravity transcripts, input_tokens is uncached new input (separate from cache_read_tokens).
      const inputUncached = Math.max(0, Math.round(obj.input_tokens ?? 0));
      const cacheRead = Math.max(0, Math.round(obj.cache_read_tokens ?? 0));
      const output = Math.max(0, Math.round(obj.output_tokens ?? 0));
      if (inputUncached + cacheRead + output === 0) continue;

      const rawModel = obj.model ?? "";
      const model = prettifyModelName(rawModel, "Gemini");
      const low = model.toLowerCase();
      const providerFamily = low.includes("claude")
        ? "Claude"
        : low.includes("gpt")
          ? "Codex"
          : "Gemini";

      events.push({
        tsMs,
        agentLabel: "Antigravity",
        providerFamily,
        model,
        inputUncached,
        cacheRead,
        output,
        reasoning: 0,
      });
    } catch {
      // ignore malformed line
    }
  }
  return events;
}

function parseCodexSession(content: string): RawTokenEvent[] {
  const events: RawTokenEvent[] = [];
  let curModel = "";
  let prevTot: { inT: number; crT: number; outT: number; rsnT: number } | null = null;

  for (const line of content.split("\n")) {
    if (!line) continue;
    if (line.includes('"turn_context"') || line.includes('"session_meta"')) {
      try {
        const obj = JSON.parse(line) as { payload?: { model?: string } };
        if (obj.payload?.model) curModel = obj.payload.model;
      } catch {
        // ignore
      }
      continue;
    }
    if (!line.includes('"token_count"')) continue;
    try {
      const obj = JSON.parse(line) as {
        type?: string;
        timestamp?: string;
        payload?: {
          type?: string;
          info?: {
            total_token_usage?: {
              input_tokens?: number;
              cached_input_tokens?: number;
              output_tokens?: number;
              reasoning_output_tokens?: number;
            };
          };
        };
      };
      if (obj.type !== "event_msg" || obj.payload?.type !== "token_count") continue;
      const tot = obj.payload.info?.total_token_usage;
      if (!tot) continue;

      const inT = Math.max(0, Math.round(tot.input_tokens ?? 0));
      const crT = Math.max(0, Math.round(tot.cached_input_tokens ?? 0));
      const outT = Math.max(0, Math.round(tot.output_tokens ?? 0));
      const rsnT = Math.max(0, Math.round(tot.reasoning_output_tokens ?? 0));

      let dIn: number;
      let dCr: number;
      let dOut: number;
      let dRsn: number;
      if (!prevTot || inT < prevTot.inT || outT < prevTot.outT) {
        dIn = inT;
        dCr = crT;
        dOut = outT;
        dRsn = rsnT;
      } else {
        dIn = inT - prevTot.inT;
        dCr = Math.max(0, crT - prevTot.crT);
        dOut = outT - prevTot.outT;
        dRsn = Math.max(0, rsnT - prevTot.rsnT);
      }
      prevTot = { inT, crT, outT, rsnT };
      if (dIn === 0 && dCr === 0 && dOut === 0) continue;

      if (!obj.timestamp) continue;
      const tsMs = Date.parse(obj.timestamp);
      if (!Number.isFinite(tsMs)) continue;

      // In Codex token_count, input_tokens includes cached_input_tokens.
      const inputUncached = Math.max(0, dIn - dCr);
      events.push({
        tsMs,
        agentLabel: "Codex",
        providerFamily: "Codex",
        model: prettifyModelName(curModel, "Codex"),
        inputUncached,
        cacheRead: dCr,
        output: dOut,
        reasoning: dRsn,
      });
    } catch {
      // ignore malformed line
    }
  }
  return events;
}

function parsePiSession(content: string): RawTokenEvent[] {
  const events: RawTokenEvent[] = [];
  for (const line of content.split("\n")) {
    if (!line || !line.includes('"usage"')) continue;
    try {
      const obj = JSON.parse(line) as {
        timestamp?: string;
        message?: {
          model?: string;
          provider?: string;
          usage?: {
            input?: number;
            output?: number;
            cacheRead?: number;
            cacheWrite?: number;
            reasoning?: number;
          };
        };
      };
      const usage = obj.message?.usage;
      if (!usage || !obj.timestamp) continue;
      const tsMs = Date.parse(obj.timestamp);
      if (!Number.isFinite(tsMs)) continue;

      const inputUncached = Math.max(0, Math.round((usage.input ?? 0) + (usage.cacheWrite ?? 0)));
      const cacheRead = Math.max(0, Math.round(usage.cacheRead ?? 0));
      const output = Math.max(0, Math.round(usage.output ?? 0));
      const reasoning = Math.max(0, Math.round(usage.reasoning ?? 0));
      if (inputUncached + cacheRead + output === 0) continue;

      const model = prettifyModelName(obj.message?.model, "Pi");
      events.push({
        tsMs,
        agentLabel: "Pi",
        providerFamily: "Pi",
        model,
        inputUncached,
        cacheRead,
        output,
        reasoning,
      });
    } catch {
      // ignore
    }
  }
  return events;
}

function parseClaudeSession(content: string): RawTokenEvent[] {
  const events: RawTokenEvent[] = [];
  for (const line of content.split("\n")) {
    if (!line || !line.includes('"usage"')) continue;
    try {
      const obj = JSON.parse(line) as {
        timestamp?: string;
        message?: {
          model?: string;
          usage?: {
            input_tokens?: number;
            cache_read_input_tokens?: number;
            cache_creation_input_tokens?: number;
            output_tokens?: number;
          };
        };
      };
      const usage = obj.message?.usage;
      if (!usage || !obj.timestamp) continue;
      const tsMs = Date.parse(obj.timestamp);
      if (!Number.isFinite(tsMs)) continue;

      const inputUncached = Math.max(
        0,
        Math.round((usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0)),
      );
      const cacheRead = Math.max(0, Math.round(usage.cache_read_input_tokens ?? 0));
      const output = Math.max(0, Math.round(usage.output_tokens ?? 0));
      if (inputUncached + cacheRead + output === 0) continue;

      events.push({
        tsMs,
        agentLabel: "Claude Code",
        providerFamily: normalizeProviderFamily("claude"),
        model: prettifyModelName(obj.message?.model, "Claude"),
        inputUncached,
        cacheRead,
        output,
        reasoning: 0,
      });
    } catch {
      // ignore
    }
  }
  return events;
}

interface TokenSnapshotCache {
  loadedAt: number;
  events: RawTokenEvent[];
  sources: string[];
}

let cachedTokens: TokenSnapshotCache | null = null;
const TOKEN_SCAN_TTL_MS = 25_000;

export function readLocalTokenEvents(): { events: RawTokenEvent[]; sources: string[] } {
  if (cachedTokens && Date.now() - cachedTokens.loadedAt < TOKEN_SCAN_TTL_MS) {
    return { events: cachedTokens.events, sources: cachedTokens.sources };
  }

  const home = os.homedir();
  const events: RawTokenEvent[] = [];
  const sourceSet = new Set<string>();

  // 1. Antigravity CLI transcripts
  const agyBrainRoot = path.join(home, ".gemini", "antigravity-cli", "brain");
  if (fs.existsSync(agyBrainRoot)) {
    try {
      for (const entry of fs.readdirSync(agyBrainRoot, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const transcript = path.join(agyBrainRoot, entry.name, ".system_generated", "logs", "transcript.jsonl");
        if (!fs.existsSync(transcript)) continue;
        const parsed = withFileCache(transcript, parseAntigravityTranscript);
        if (parsed.length > 0) {
          sourceSet.add("Antigravity");
          for (const ev of parsed) events.push(ev);
        }
      }
    } catch {
      // ignore
    }
  }

  // 2. Codex sessions & archived sessions
  const codexFiles: string[] = [];
  collectFilesRecursive(path.join(home, ".codex", "sessions"), ".jsonl", codexFiles);
  collectFilesRecursive(path.join(home, ".codex", "archived_sessions"), ".jsonl", codexFiles);
  for (const f of codexFiles) {
    const parsed = withFileCache(f, parseCodexSession);
    if (parsed.length > 0) {
      sourceSet.add("Codex");
      for (const ev of parsed) events.push(ev);
    }
  }

  // 3. Pi sessions
  const piFiles: string[] = [];
  collectFilesRecursive(path.join(home, ".pi", "agent", "sessions"), ".jsonl", piFiles);
  for (const f of piFiles) {
    const parsed = withFileCache(f, parsePiSession);
    if (parsed.length > 0) {
      sourceSet.add("Pi");
      for (const ev of parsed) events.push(ev);
    }
  }

  // 4. Claude Code sessions
  const claudeFiles: string[] = [];
  collectFilesRecursive(path.join(home, ".claude", "projects"), ".jsonl", claudeFiles);
  for (const f of claudeFiles) {
    const parsed = withFileCache(f, parseClaudeSession);
    if (parsed.length > 0) {
      sourceSet.add("Claude Code");
      for (const ev of parsed) events.push(ev);
    }
  }

  const sources = Array.from(sourceSet);
  cachedTokens = { loadedAt: Date.now(), events, sources };
  return { events, sources };
}
