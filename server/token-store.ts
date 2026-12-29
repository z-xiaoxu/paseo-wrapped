import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { normalizeProviderFamily, prettifyModelName } from "./aggregator";
import { extractSkillNamesFromToolDetail, type CliRead } from "./skill-reads";
import { scanUsage, type TokenBucket, type UsageCacheHandle } from "./usage-scanner";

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

export function hydrateTokenEvents(rows: TokenBucket[]): RawTokenEvent[] {
  return rows.map(([tsMs, agentLabel, rawModel, inputUncached, cacheRead, output, reasoning]) => {
    const providerFamily = normalizeProviderFamily(agentLabel);
    const model = prettifyModelName(rawModel, providerFamily);
    return { tsMs, agentLabel, providerFamily, model, inputUncached, cacheRead, output, reasoning };
  });
}

interface TokenSnapshot {
  loadedAt: number;
  events: RawTokenEvent[];
  sources: string[];
  reads: CliRead[];
}

const requireNode = createRequire(path.join(os.homedir(), "package.json"));
const memoryFileCache: UsageCacheHandle = { loaded: false, entries: {} };
let cachedTokens: TokenSnapshot | null = null;
let tokenScanInFlight: Promise<TokenSnapshot> | null = null;
const TOKEN_SCAN_TTL_MS = 25_000;

export async function readLocalTokenEvents(): Promise<TokenSnapshot> {
  if (cachedTokens && Date.now() - cachedTokens.loadedAt < TOKEN_SCAN_TTL_MS) return cachedTokens;
  if (tokenScanInFlight) return tokenScanInFlight;
  tokenScanInFlight = scanUsage(requireNode, extractSkillNamesFromToolDetail, memoryFileCache).then((scan) => {
    const events = hydrateTokenEvents(scan.events);
    const sources = Array.from(new Set(events.map((event) => event.agentLabel)));
    cachedTokens = { loadedAt: Date.now(), events, sources, reads: scan.reads };
    return cachedTokens;
  }).finally(() => {
    tokenScanInFlight = null;
  });
  return tokenScanInFlight;
}
