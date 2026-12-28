import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import zlib from "node:zlib";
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
let diskCacheLoaded = false;

function getLocalCachePath(): { dir: string; file: string } {
  const dir = path.join(os.homedir(), ".cache");
  return { dir, file: path.join(dir, "paseo-wrapped-local-token-cache-v2.json") };
}

function loadDiskCacheOnce(): void {
  if (diskCacheLoaded) return;
  diskCacheLoaded = true;
  const { file } = getLocalCachePath();
  try {
    if (!fs.existsSync(file)) return;
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as {
      v?: number;
      files?: Record<string, { m: number; s: number; e: RawTokenEvent[] }>;
    };
    if (parsed && parsed.v === 2 && parsed.files && typeof parsed.files === "object") {
      for (const [k, v] of Object.entries(parsed.files)) {
        if (v && typeof v.m === "number" && typeof v.s === "number" && Array.isArray(v.e)) {
          fileCache.set(k, { mtimeMs: v.m, size: v.s, events: v.e });
        }
      }
    }
  } catch {
    // Ignore corrupt/unreadable cache file; rebuild cleanly
  }
}

function saveDiskCache(): void {
  const { dir, file } = getLocalCachePath();
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const out: Record<string, { m: number; s: number; e: RawTokenEvent[] }> = {};
    for (const [k, v] of fileCache.entries()) {
      out[k] = { m: v.mtimeMs, s: v.size, e: v.events };
    }
    const tmp = `${file}.tmp.${process.pid}.${Math.random().toString(36).slice(2)}`;
    fs.writeFileSync(tmp, JSON.stringify({ v: 2, files: out }), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch {
    // Ignore read-only filesystem errors
  }
}

function supportsZstd(): boolean {
  return typeof (zlib as { createZstdDecompress?: unknown }).createZstdDecompress === "function";
}

function collectFilesRecursive(
  dir: string,
  suffixes: readonly string[],
  out: string[],
  maxDepth = 5,
): void {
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
      collectFilesRecursive(full, suffixes, out, maxDepth - 1);
    } else if (entry.isFile() && suffixes.some((s) => entry.name.endsWith(s))) {
      out.push(full);
    }
  }
}

async function forEachLine(filePath: string, onLine: (line: string) => void): Promise<void> {
  const isZst = filePath.endsWith(".zst");
  if (isZst && !supportsZstd()) return;

  const fileStream = fs.createReadStream(filePath);
  const inputStream = isZst
    ? fileStream.pipe(
        (zlib as unknown as { createZstdDecompress: () => NodeJS.ReadWriteStream }).createZstdDecompress(),
      )
    : fileStream;

  const rl = readline.createInterface({
    input: inputStream,
    crlfDelay: Number.POSITIVE_INFINITY,
  });

  try {
    for await (const line of rl) {
      if (line) onLine(line);
    }
  } catch {
    // Ignore truncated/corrupted trailing stream bytes
  } finally {
    rl.close();
    fileStream.destroy();
  }
}

function compactEventsByHalfHour(events: RawTokenEvent[]): RawTokenEvent[] {
  if (events.length <= 1) return events;
  const map = new Map<string, RawTokenEvent>();
  for (const ev of events) {
    const slot = Math.floor(ev.tsMs / 1_800_000) * 1_800_000;
    const key = `${slot}\0${ev.agentLabel}\0${ev.providerFamily}\0${ev.model}`;
    const cur = map.get(key);
    if (!cur) {
      map.set(key, { ...ev, tsMs: slot });
    } else {
      cur.inputUncached += ev.inputUncached;
      cur.cacheRead += ev.cacheRead;
      cur.output += ev.output;
      cur.reasoning += ev.reasoning;
    }
  }
  return Array.from(map.values());
}

async function withFileCache(
  filePath: string,
  parser: (fp: string) => Promise<RawTokenEvent[]>,
  dirtyFlag: { dirty: boolean },
): Promise<RawTokenEvent[]> {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch {
    if (fileCache.delete(filePath)) dirtyFlag.dirty = true;
    return [];
  }
  const mtimeMs = Math.round(stat.mtimeMs);
  const hit = fileCache.get(filePath);
  if (hit && hit.mtimeMs === mtimeMs && hit.size === stat.size) {
    return hit.events;
  }
  const events = compactEventsByHalfHour(await parser(filePath));
  fileCache.set(filePath, { mtimeMs, size: stat.size, events });
  dirtyFlag.dirty = true;
  return events;
}

async function parseAntigravityTranscript(filePath: string): Promise<RawTokenEvent[]> {
  const events: RawTokenEvent[] = [];
  await forEachLine(filePath, (line) => {
    if (!line.includes("input_tokens")) return;
    try {
      const obj = JSON.parse(line) as {
        created_at?: string;
        model?: string;
        input_tokens?: number;
        cache_read_tokens?: number;
        output_tokens?: number;
      };
      if (typeof obj.input_tokens !== "number" && typeof obj.output_tokens !== "number") return;
      if (!obj.created_at) return;
      const tsMs = Date.parse(obj.created_at);
      if (!Number.isFinite(tsMs)) return;

      // In Antigravity transcripts, input_tokens is uncached new input (separate from cache_read_tokens).
      const inputUncached = Math.max(0, Math.round(obj.input_tokens ?? 0));
      const cacheRead = Math.max(0, Math.round(obj.cache_read_tokens ?? 0));
      const output = Math.max(0, Math.round(obj.output_tokens ?? 0));
      if (inputUncached + cacheRead + output === 0) return;

      const model = prettifyModelName(obj.model ?? "", "Gemini");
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
  });
  return events;
}

async function parseCodexSession(filePath: string): Promise<RawTokenEvent[]> {
  const events: RawTokenEvent[] = [];
  let curModel = "";
  let prevTot: { inT: number; crT: number; outT: number; rsnT: number } | null = null;

  await forEachLine(filePath, (line) => {
    if (line.includes('"turn_context"') || line.includes('"session_meta"')) {
      try {
        const obj = JSON.parse(line) as { payload?: { model?: string } };
        if (obj.payload?.model) curModel = obj.payload.model;
      } catch {
        // ignore
      }
      return;
    }
    if (!line.includes('"token_count"')) return;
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
      if (obj.type !== "event_msg" || obj.payload?.type !== "token_count") return;
      const tot = obj.payload.info?.total_token_usage;
      if (!tot || !obj.timestamp) return;
      const tsMs = Date.parse(obj.timestamp);
      if (!Number.isFinite(tsMs)) return;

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
      // Only advance cumulative baseline after timestamp validation succeeded.
      prevTot = { inT, crT, outT, rsnT };
      if (dIn === 0 && dCr === 0 && dOut === 0) return;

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
  });
  return events;
}

async function parsePiSession(filePath: string): Promise<RawTokenEvent[]> {
  const events: RawTokenEvent[] = [];
  await forEachLine(filePath, (line) => {
    if (!line.includes('"usage"')) return;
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
      if (!usage || !obj.timestamp) return;
      const tsMs = Date.parse(obj.timestamp);
      if (!Number.isFinite(tsMs)) return;

      const inputUncached = Math.max(0, Math.round((usage.input ?? 0) + (usage.cacheWrite ?? 0)));
      const cacheRead = Math.max(0, Math.round(usage.cacheRead ?? 0));
      const output = Math.max(0, Math.round(usage.output ?? 0));
      const reasoning = Math.max(0, Math.round(usage.reasoning ?? 0));
      if (inputUncached + cacheRead + output === 0) return;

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
  });
  return events;
}

async function parseClaudeSession(filePath: string): Promise<RawTokenEvent[]> {
  // Deduplicate by message.id / requestId so streaming progress rows with updated output counts
  // keep only the final effective usage snapshot per request.
  const keyed = new Map<string, RawTokenEvent>();
  const unkeyed: RawTokenEvent[] = [];

  await forEachLine(filePath, (line) => {
    if (!line.includes('"usage"')) return;
    try {
      const obj = JSON.parse(line) as {
        timestamp?: string;
        requestId?: string;
        message?: {
          id?: string;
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
      if (!usage || !obj.timestamp) return;
      const tsMs = Date.parse(obj.timestamp);
      if (!Number.isFinite(tsMs)) return;

      const inputUncached = Math.max(
        0,
        Math.round((usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0)),
      );
      const cacheRead = Math.max(0, Math.round(usage.cache_read_input_tokens ?? 0));
      const output = Math.max(0, Math.round(usage.output_tokens ?? 0));
      if (inputUncached + cacheRead + output === 0) return;

      const ev: RawTokenEvent = {
        tsMs,
        agentLabel: "Claude Code",
        providerFamily: normalizeProviderFamily("claude"),
        model: prettifyModelName(obj.message?.model, "Claude"),
        inputUncached,
        cacheRead,
        output,
        reasoning: 0,
      };

      const dedupKey = obj.requestId
        ? `r:${obj.requestId}`
        : obj.message?.id
          ? `m:${obj.message.id}`
          : null;
      if (dedupKey) {
        keyed.set(dedupKey, ev);
      } else {
        unkeyed.push(ev);
      }
    } catch {
      // ignore
    }
  });

  return [...keyed.values(), ...unkeyed];
}

interface TokenSnapshotCache {
  loadedAt: number;
  events: RawTokenEvent[];
  sources: string[];
}

let cachedTokens: TokenSnapshotCache | null = null;
let tokenScanInFlight: Promise<{ events: RawTokenEvent[]; sources: string[] }> | null = null;
const TOKEN_SCAN_TTL_MS = 25_000;

export async function readLocalTokenEvents(): Promise<{
  events: RawTokenEvent[];
  sources: string[];
}> {
  if (cachedTokens && Date.now() - cachedTokens.loadedAt < TOKEN_SCAN_TTL_MS) {
    return { events: cachedTokens.events, sources: cachedTokens.sources };
  }
  if (tokenScanInFlight) return tokenScanInFlight;

  const task = (async () => {
    loadDiskCacheOnce();
    const home = os.homedir();
    const events: RawTokenEvent[] = [];
    const sourceSet = new Set<string>();
    const seenPaths = new Set<string>();
    const dirtyFlag = { dirty: false };

    // 1. Antigravity CLI transcripts
    const agyBrainRoot = path.join(home, ".gemini", "antigravity-cli", "brain");
    if (fs.existsSync(agyBrainRoot)) {
      try {
        for (const entry of fs.readdirSync(agyBrainRoot, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const transcript = path.join(
            agyBrainRoot,
            entry.name,
            ".system_generated",
            "logs",
            "transcript.jsonl",
          );
          if (!fs.existsSync(transcript)) continue;
          seenPaths.add(transcript);
          const parsed = await withFileCache(transcript, parseAntigravityTranscript, dirtyFlag);
          if (parsed.length > 0) {
            sourceSet.add("Antigravity");
            for (const ev of parsed) events.push(ev);
          }
        }
      } catch {
        // ignore
      }
    }

    // 2. Codex sessions & archived sessions (both .jsonl and zstd-compressed .jsonl.zst)
    const codexSuffixes = supportsZstd() ? [".jsonl", ".jsonl.zst"] : [".jsonl"];
    const codexFiles: string[] = [];
    collectFilesRecursive(path.join(home, ".codex", "sessions"), codexSuffixes, codexFiles);
    collectFilesRecursive(
      path.join(home, ".codex", "archived_sessions"),
      codexSuffixes,
      codexFiles,
    );
    for (const f of codexFiles) {
      seenPaths.add(f);
      const parsed = await withFileCache(f, parseCodexSession, dirtyFlag);
      if (parsed.length > 0) {
        sourceSet.add("Codex");
        for (const ev of parsed) events.push(ev);
      }
    }

    // 3. Pi sessions
    const piFiles: string[] = [];
    collectFilesRecursive(path.join(home, ".pi", "agent", "sessions"), [".jsonl"], piFiles);
    for (const f of piFiles) {
      seenPaths.add(f);
      const parsed = await withFileCache(f, parsePiSession, dirtyFlag);
      if (parsed.length > 0) {
        sourceSet.add("Pi");
        for (const ev of parsed) events.push(ev);
      }
    }

    // 4. Claude Code sessions
    const claudeFiles: string[] = [];
    collectFilesRecursive(path.join(home, ".claude", "projects"), [".jsonl"], claudeFiles);
    for (const f of claudeFiles) {
      seenPaths.add(f);
      const parsed = await withFileCache(f, parseClaudeSession, dirtyFlag);
      if (parsed.length > 0) {
        sourceSet.add("Claude Code");
        for (const ev of parsed) events.push(ev);
      }
    }

    // Prune deleted files from in-memory cache so it cannot grow unbounded
    for (const key of fileCache.keys()) {
      if (!seenPaths.has(key)) {
        fileCache.delete(key);
        dirtyFlag.dirty = true;
      }
    }

    if (dirtyFlag.dirty) saveDiskCache();

    const sources = Array.from(sourceSet);
    cachedTokens = { loadedAt: Date.now(), events, sources };
    return { events, sources };
  })().finally(() => {
    tokenScanInFlight = null;
  });

  tokenScanInFlight = task;
  return task;
}
