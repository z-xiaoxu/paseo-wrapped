import os from "node:os";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { aggregateWrappedStats } from "./server/aggregator";
import { readLocalHostData } from "./server/local-store";
import { fetchAllOnlineRemoteHosts, warmupOnlineRemoteHosts } from "./server/remote-store";
import { fetchAllRemoteTokenEvents, warmupRemoteTokenEvents } from "./server/remote-token-store";
import { readLocalTokenEvents } from "./server/token-store";
import { getWrappedStatsRpc, wrappedPrefsSettings } from "./shared/stats";

export default function contribute(server: PluginServerContext) {
  let stopped = false;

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

    const localData = readLocalHostData(selfServerId, selfLabel);
    const localTokens = readLocalTokenEvents();
    const datasets = [localData];
    const tokenEvents = [...localTokens.events];
    const tokenSourceSet = new Set<string>(localTokens.sources);
    let tokenHostCount = 1;

    if (input.scope === "all" && onlineRemotes.length > 0) {
      const [remoteDatasets, remoteTokens] = await Promise.all([
        fetchAllOnlineRemoteHosts(paseo, onlineRemotes),
        fetchAllRemoteTokenEvents(onlineRemotes),
      ]);
      datasets.push(...remoteDatasets);
      for (const ev of remoteTokens.events) tokenEvents.push(ev);
      for (const src of remoteTokens.sources) tokenSourceSet.add(src);
      tokenHostCount += remoteTokens.succeededHosts;
    } else if (!stopped && onlineRemotes.length > 0) {
      // Silently warm up remote hosts & remote token caches while viewing Local,
      // so switching to "All Hosts" is instant.
      warmupOnlineRemoteHosts(paseo, onlineRemotes);
      warmupRemoteTokenEvents(onlineRemotes);
    }

    return aggregateWrappedStats({
      datasets,
      tokenEvents,
      tokenSources: Array.from(tokenSourceSet),
      tokenHostCount,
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
    stopped = true;
  };
}
