import path from "node:path";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import {
  type HostRawData,
  type RawPromptEvent,
  type RawSkillEvent,
  type RawToolEvent,
  type RawTurnInterval,
  extractSkillNamesFromToolDetail,
  normalizeAgentLabel,
  normalizeProviderFamily,
  prettifyModelName,
} from "./aggregator";

type PaseoApi = PluginHandlerContext["paseo"];

interface RemoteCacheEntry {
  fetchedAt: number;
  data: HostRawData;
}

const remoteCache = new Map<string, RemoteCacheEntry>();
const remoteInFlight = new Map<string, Promise<HostRawData>>();
const REMOTE_CACHE_TTL_MS = 3 * 60_000;
const MAX_UNTAGGED_GAP_MS = 15 * 60_000;
const MAX_REMOTE_AGENTS = 180;
const MAX_PAGES_PER_AGENT = 5;
const CONCURRENCY = 6;

function projectFromCwd(cwd: string | null | undefined, hostLabel: string): string {
  if (!cwd) return hostLabel;
  const cleaned = cwd.replace(/[\\/]+$/, "");
  const base = path.basename(cleaned);
  return base ? `${base} (${hostLabel})` : hostLabel;
}

async function mapConcurrent<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;

  async function runWorker() {
    while (true) {
      const idx = nextIndex++;
      if (idx >= items.length) return;
      results[idx] = await worker(items[idx]);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => runWorker());
  await Promise.all(workers);
  return results;
}

function refreshSingleRemoteHost(
  paseo: PaseoApi,
  serverId: string,
  hostLabel: string,
): Promise<HostRawData> {
  const existing = remoteInFlight.get(serverId);
  if (existing) return existing;

  const task = (async (): Promise<HostRawData> => {
    const remote = await paseo.hosts.client(serverId);
    const prompts: RawPromptEvent[] = [];
    const turns: RawTurnInterval[] = [];
    const tools: RawToolEvent[] = [];
    const skills: RawSkillEvent[] = [];

    try {
    const listed = await remote.agents.list({
      filter: { includeArchived: true, excludeSubagents: true },
      page: { limit: MAX_REMOTE_AGENTS },
    });

    const agents = listed.entries.slice(0, MAX_REMOTE_AGENTS);

    await mapConcurrent(agents, CONCURRENCY, async (entry) => {
      const agent = entry.agent;
      const agentId = agent.id;
      const agentKey = `${serverId}:${agentId}`;
      const baseProvider = agent.provider;
      const baseModel = agent.model ?? "";
      const title = agent.title?.trim() || `Agent ${agentId.slice(0, 8)}`;
      const project = projectFromCwd(agent.cwd, hostLabel);

      const handle = remote.agents.ref(agentId);
      const collected: Array<{
        provider: string;
        turnId?: string;
        timestamp: string;
        item: {
          type: string;
          name?: string;
          toModel?: string;
          detail?: { filePath?: string; path?: string; command?: string };
        };
      }> = [];

      try {
        let page = await handle.timeline.refetch({
          direction: "tail",
          limit: 200,
          projection: "canonical",
        });
        for (const e of page.entries) {
          collected.push(e as (typeof collected)[number]);
        }

        let pages = 1;
        while (page.hasOlder && page.startCursor && pages < MAX_PAGES_PER_AGENT) {
          page = await handle.timeline.refetch({
            direction: "before",
            cursor: page.startCursor,
            limit: 200,
            projection: "canonical",
          });
          if (page.entries.length === 0) break;
          // Prepend older page entries
          const older = page.entries as (typeof collected)[number][];
          collected.unshift(...older);
          pages += 1;
        }
      } catch {
        return;
      }

      let curModel = baseModel;
      const turnBounds = new Map<
        string,
        { startMs: number; endMs: number; agentLabel: string; providerFamily: string; model: string }
      >();
      let untaggedCur: {
        startMs: number;
        endMs: number;
        agentLabel: string;
        providerFamily: string;
        model: string;
      } | null = null;

      for (const row of collected) {
        const tsMs = Date.parse(row.timestamp);
        if (!Number.isFinite(tsMs)) continue;

        const itemType = row.item.type;
        if (itemType === "provider_switch" && typeof row.item.toModel === "string" && row.item.toModel) {
          curModel = row.item.toModel;
        }
        if (itemType === "tool_call") {
          if (typeof row.item.name === "string" && row.item.name) {
            tools.push({ tsMs, name: row.item.name });
          }
          const detail = row.item.detail;
          if (detail) {
            const detected = extractSkillNamesFromToolDetail(
              detail.filePath ?? detail.path,
              detail.command,
            );
            for (const skName of detected) {
              skills.push({ tsMs, name: skName, agentKey });
            }
          }
        }

        const rawProv = row.provider || baseProvider;
        const agentLabel = normalizeAgentLabel(rawProv);
        const providerFamily = normalizeProviderFamily(rawProv);
        const model = prettifyModelName(curModel || baseModel, providerFamily);

        if (itemType === "user_message") {
          prompts.push({
            tsMs,
            agentKey,
            agentId,
            serverId,
            hostLabel,
            title,
            agentLabel,
            providerFamily,
            model,
            project,
          });
        }

        if (row.turnId) {
          const existing = turnBounds.get(row.turnId);
          if (!existing) {
            turnBounds.set(row.turnId, { startMs: tsMs, endMs: tsMs, agentLabel, providerFamily, model });
          } else {
            if (tsMs < existing.startMs) existing.startMs = tsMs;
            if (tsMs > existing.endMs) existing.endMs = tsMs;
          }
        } else if (itemType === "user_message") {
          if (untaggedCur) {
            turns.push({
              startMs: untaggedCur.startMs,
              endMs: untaggedCur.endMs,
              agentKey,
              agentLabel: untaggedCur.agentLabel,
              providerFamily: untaggedCur.providerFamily,
              model: untaggedCur.model,
            });
          }
          untaggedCur = { startMs: tsMs, endMs: tsMs, agentLabel, providerFamily, model };
        } else if (untaggedCur) {
          if (tsMs - untaggedCur.endMs <= MAX_UNTAGGED_GAP_MS) {
            untaggedCur.endMs = tsMs;
          } else {
            turns.push({
              startMs: untaggedCur.startMs,
              endMs: untaggedCur.endMs,
              agentKey,
              agentLabel: untaggedCur.agentLabel,
              providerFamily: untaggedCur.providerFamily,
              model: untaggedCur.model,
            });
            untaggedCur = null;
          }
        }
      }

      if (untaggedCur) {
        turns.push({
          startMs: untaggedCur.startMs,
          endMs: untaggedCur.endMs,
          agentKey,
          agentLabel: untaggedCur.agentLabel,
          providerFamily: untaggedCur.providerFamily,
          model: untaggedCur.model,
        });
      }
      for (const tb of turnBounds.values()) {
        turns.push({
          startMs: tb.startMs,
          endMs: tb.endMs,
          agentKey,
          agentLabel: tb.agentLabel,
          providerFamily: tb.providerFamily,
          model: tb.model,
        });
      }
    });
    } finally {
      await remote.dispose();
    }

    const data: HostRawData = { serverId: serverId, hostLabel, prompts, turns, tools, skills };
    remoteCache.set(serverId, { fetchedAt: Date.now(), data });
    return data;
  })().finally(() => {
    remoteInFlight.delete(serverId);
  });

  remoteInFlight.set(serverId, task);
  return task;
}

async function fetchSingleRemoteHost(
  paseo: PaseoApi,
  serverId: string,
  hostLabel: string,
): Promise<HostRawData> {
  const cached = remoteCache.get(serverId);
  if (cached) {
    if (Date.now() - cached.fetchedAt < REMOTE_CACHE_TTL_MS) {
      return cached.data;
    }
    // Stale-while-revalidate: serve cached remote host snapshot immediately while refreshing silently
    void refreshSingleRemoteHost(paseo, serverId, hostLabel).catch((err) => {
      console.error(`[paseo-wrapped] background remote host refresh failed for ${hostLabel}:`, err);
    });
    return cached.data;
  }
  return refreshSingleRemoteHost(paseo, serverId, hostLabel);
}

export function warmupOnlineRemoteHosts(
  paseo: PaseoApi,
  remoteTargets: Array<{ serverId: string; label: string }>,
): void {
  for (const h of remoteTargets) {
    const cached = remoteCache.get(h.serverId);
    if (!cached || Date.now() - cached.fetchedAt >= REMOTE_CACHE_TTL_MS) {
      void refreshSingleRemoteHost(paseo, h.serverId, h.label).catch((err) => {
        console.error(`[paseo-wrapped] warmup remote host failed for ${h.label}:`, err);
      });
    }
  }
}

export async function fetchAllOnlineRemoteHosts(
  paseo: PaseoApi,
  remoteTargets: Array<{ serverId: string; label: string }>,
): Promise<HostRawData[]> {
  const settled = await Promise.allSettled(
    remoteTargets.map((h) => fetchSingleRemoteHost(paseo, h.serverId, h.label)),
  );
  const results: HostRawData[] = [];
  for (const item of settled) {
    if (item.status === "fulfilled") {
      results.push(item.value);
    } else {
      console.error("[paseo-wrapped] failed to read remote host:", item.reason);
    }
  }
  return results;
}
