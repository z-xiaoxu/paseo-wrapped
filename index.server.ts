import os from "node:os";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { aggregateWrappedStats } from "./server/aggregator";
import { readLocalHostData } from "./server/local-store";
import {
  fetchAllOnlineRemoteHosts,
  resetRemoteHostLifecycle,
  stopRemoteHostFetches,
} from "./server/remote-store";
import {
  fetchAllRemoteSshData,
  resetRemoteTokenLifecycle,
  stopRemoteTokenScans,
} from "./server/remote-token-store";
import { readLocalTokenEvents } from "./server/token-store";
import { getWrappedStatsRpc, wrappedPrefsSettings } from "./shared/stats";

export default function contribute(server: PluginServerContext) {
  resetRemoteHostLifecycle();
  resetRemoteTokenLifecycle();

  server.registerSettings(wrappedPrefsSettings);
  server.handle(getWrappedStatsRpc, async (input, { paseo }) => {
    let selfServerId: string | null = null;
    let selfLabel = os.hostname();
    const onlineRemotes: Array<{
      serverId: string;
      label: string;
      targetDescription: string;
    }> = [];

    try {
      const dir = await paseo.hosts.list();
      selfServerId = dir.self.serverId;
      selfLabel = dir.self.label || selfLabel;
      for (const h of dir.hosts) {
        if (h.enabled && h.status === "online" && h.serverId && h.serverId !== selfServerId) {
          onlineRemotes.push({
            serverId: h.serverId,
            label: h.label || h.serverId.slice(0, 12),
            targetDescription: h.targetDescription || "",
          });
        }
      }
    } catch (err) {
      console.error("[paseo-wrapped] failed to list connected hosts:", err);
    }

    let localTokensOk = true;
    let localTokens: Awaited<ReturnType<typeof readLocalTokenEvents>>;
    try {
      localTokens = await readLocalTokenEvents();
    } catch (err) {
      localTokensOk = false;
      console.error("[paseo-wrapped] local token scan failed:", err);
      localTokens = { loadedAt: Date.now(), events: [], sources: [], reads: [] };
    }
    const localData = readLocalHostData(selfServerId, selfLabel, localTokens.reads);
    const datasets = [localData];
    const tokenEvents = [...localTokens.events];
    const tokenSourceSet = new Set<string>(localTokens.sources);

    // Local mode stays strictly local (no remote SDK or SSH calls).
    let totalHostCount = 1;
    let tokenHostCount = localTokensOk ? 1 : 0;

    if (input.scope === "all" && onlineRemotes.length > 0) {
      // Single-SSH combined fetch retrieves BOTH token logs AND complete Paseo SQLite activity
      // (~2ms SQLite vs 200+ SDK RPCs), with Paseo SDK kept as automatic fallback for non-SSH hosts.
      const sshByHost = await fetchAllRemoteSshData(onlineRemotes);
      const sdkFallbackTargets: Array<{ serverId: string; label: string }> = [];

      totalHostCount = 1 + onlineRemotes.length;
      for (const target of onlineRemotes) {
        const res = sshByHost.get(target.serverId);
        if (res && res.tokensOk) {
          tokenHostCount += 1;
          for (const ev of res.events) tokenEvents.push(ev);
          for (const src of res.sources) tokenSourceSet.add(src);
        }
        if (res && res.activity) {
          datasets.push(res.activity);
        } else {
          sdkFallbackTargets.push({ serverId: target.serverId, label: target.label });
        }
      }

      if (sdkFallbackTargets.length > 0) {
        const sdkDatasets = await fetchAllOnlineRemoteHosts(paseo, sdkFallbackTargets);
        datasets.push(...sdkDatasets);
      }
    }

    return aggregateWrappedStats({
      datasets,
      tokenEvents,
      tokenSources: Array.from(tokenSourceSet),
      tokenHostCount,
      totalHostCount,
      scope: input.scope,
      range: input.range,
      month: input.month,
      timezoneOffsetMinutes: input.timezoneOffsetMinutes,
      hostLabel: selfLabel,
      selfServerId,
      connectedOnlineHosts: onlineRemotes.length,
    });
  });

  return () => {
    stopRemoteTokenScans();
    stopRemoteHostFetches();
  };
}
