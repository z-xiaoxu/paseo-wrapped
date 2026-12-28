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
  fetchAllRemoteTokenEvents,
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

    const localData = readLocalHostData(selfServerId, selfLabel);
    const localTokens = await readLocalTokenEvents();
    const datasets = [localData];
    const tokenEvents = [...localTokens.events];
    const tokenSourceSet = new Set<string>(localTokens.sources);

    // Local mode stays strictly local (no remote SDK or SSH calls).
    let totalHostCount = 1;
    let tokenHostCount = 1;

    if (input.scope === "all" && onlineRemotes.length > 0) {
      const [remoteDatasets, remoteTokensByHost] = await Promise.all([
        fetchAllOnlineRemoteHosts(paseo, onlineRemotes),
        fetchAllRemoteTokenEvents(onlineRemotes),
      ]);

      const includedRemoteIds = new Set<string>();
      for (const ds of remoteDatasets) {
        datasets.push(ds);
        if (ds.serverId) includedRemoteIds.add(ds.serverId);
      }

      // Compute coverage strictly over the same target host set so numerator <= denominator always.
      totalHostCount = 1 + onlineRemotes.length;
      for (const target of onlineRemotes) {
        const res = remoteTokensByHost.get(target.serverId);
        if (res && res.ok) {
          tokenHostCount += 1;
          for (const ev of res.events) tokenEvents.push(ev);
          for (const src of res.sources) tokenSourceSet.add(src);
        }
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
