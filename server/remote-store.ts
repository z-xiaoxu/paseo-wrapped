import path from "node:path";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import {
  type HostRawData,
  type RawPromptEvent,
  type RawToolEvent,
  type RawTurnInterval,
  normalizeAgentLabel,
  normalizeProviderFamily,
  prettifyModelName,
} from "./aggregator";
import { createSkillCollector, extractSkillNamesFromToolDetail } from "./skill-reads";

type PaseoApi = PluginHandlerContext["paseo"];

interface RemoteCacheEntry {
  fetchedAt: number;
  data: HostRawData;
}

const remoteCache = new Map<string, RemoteCacheEntry>();
const remoteInFlight = new Map<string, Promise<HostRawData>>();
let stopped = false;

const REMOTE_CACHE_TTL_MS = 3 * 60_000;
const MAX_UNTAGGED_GAP_MS = 15 * 60_000;
const MAX_REMOTE_AGENTS = 400;
const MAX_PAGES_PER_AGENT = 20;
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
    while (!stopped) {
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
    const skillCollector = createSkillCollector(extractSkillNamesFromToolDetail);

    try {
      const allAgents: Array<{
        id: string;
        provider: string;
        model?: string | null;
        title?: string | null;
        cwd?: string | null;
      }> = [];
      let cursor: string | undefined;

      // Properly paginate agent list up to MAX_REMOTE_AGENTS
      while (!stopped && allAgents.length < MAX_REMOTE_AGENTS) {
        const listed = await remote.agents.list({
          filter: { includeArchived: true, excludeSubagents: true },
          page: { limit: 100, ...(cursor ? { cursor } : {}) },
        });
        for (const entry of listed.entries) {
          if (allAgents.length >= MAX_REMOTE_AGENTS) break;
          allAgents.push({
            ...entry.agent,
            title: entry.project?.workspaceName ?? entry.agent.title,
          });
        }
        const nextCursor = (listed as { nextCursor?: string | null }).nextCursor;
        const hasMore = (listed as { hasMore?: boolean }).hasMore;
        if (!hasMore || !nextCursor || listed.entries.length === 0) break;
        cursor = nextCursor;
      }

      await mapConcurrent(allAgents, CONCURRENCY, async (agent) => {
        if (stopped) return;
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
            status?: string;
            callId?: string;
            fromModel?: string;
            toModel?: string;
            mcp?: { server?: string; tool?: string } | null;
            detail?: { filePath?: string; path?: string; command?: string; exitCode?: number; output?: string };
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
          while (!stopped && page.hasOlder && page.startCursor && pages < MAX_PAGES_PER_AGENT) {
            try {
              page = await handle.timeline.refetch({
                direction: "before",
                cursor: page.startCursor,
                limit: 200,
                projection: "canonical",
              });
            } catch {
              // Keep already collected pages instead of discarding the entire agent
              break;
            }
            if (page.entries.length === 0) break;
            const older = page.entries as (typeof collected)[number][];
            collected.unshift(...older);
            pages += 1;
          }
        } catch {
          if (collected.length === 0) return;
        }

        // Determine initial model before the first provider_switch using fromModel when available
        let curModel = baseModel;
        for (const row of collected) {
          if (row.item.type === "provider_switch") {
            if (typeof row.item.fromModel === "string" && row.item.fromModel) {
              curModel = row.item.fromModel;
            }
            break;
          }
        }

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
          if (
            itemType === "provider_switch" &&
            typeof row.item.toModel === "string" &&
            row.item.toModel
          ) {
            curModel = row.item.toModel;
          }
          if (itemType === "tool_call") {
            const mcpServer = row.item.mcp?.server;
            const mcpTool = row.item.mcp?.tool;
            if (mcpServer && mcpTool) {
              tools.push({ tsMs, name: `${mcpServer}.${mcpTool}`, isMcp: true });
            } else if (typeof row.item.name === "string" && row.item.name) {
              tools.push({ tsMs, name: row.item.name });
            }
            const detail = row.item.detail;
            skillCollector.timeline(
              agentId, row.item.callId ?? null, tsMs, row.item.status ?? null, row.item.name ?? null,
              detail?.filePath ?? detail?.path ?? null, detail?.command ?? null,
              detail?.exitCode ?? null, detail?.output ?? null,
            );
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
            const existingTurn = turnBounds.get(row.turnId);
            if (!existingTurn) {
              turnBounds.set(row.turnId, {
                startMs: tsMs,
                endMs: tsMs,
                agentLabel,
                providerFamily,
                model,
              });
            } else {
              if (tsMs < existingTurn.startMs) existingTurn.startMs = tsMs;
              if (tsMs > existingTurn.endMs) existingTurn.endMs = tsMs;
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

    const skills = skillCollector.finish(new Set(), []).map(([tsMs, name, id]) => ({
      tsMs, name, agentKey: serverId + ":" + id,
    }));
    const data: HostRawData = { serverId, hostLabel, prompts, turns, tools, skills };
    if (!stopped) {
      remoteCache.set(serverId, { fetchedAt: Date.now(), data });
    }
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
    if (!stopped) {
      void refreshSingleRemoteHost(paseo, serverId, hostLabel).catch((err) => {
        console.error(`[paseo-wrapped] background remote host refresh failed for ${hostLabel}:`, err);
      });
    }
    return cached.data;
  }
  return refreshSingleRemoteHost(paseo, serverId, hostLabel);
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

export function stopRemoteHostFetches(): void {
  stopped = true;
  remoteInFlight.clear();
}

export function resetRemoteHostLifecycle(): void {
  stopped = false;
}
