import os from "node:os";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { aggregateWrappedStats } from "./server/aggregator";
import { readLocalHostData } from "./server/local-store";
import { fetchAllOnlineRemoteHosts } from "./server/remote-store";
import { readLocalTokenEvents } from "./server/token-store";
import { getWrappedStatsRpc, wrappedPrefsSettings } from "./shared/stats";

export default function contribute(server: PluginServerContext) {
  server.registerSettings(wrappedPrefsSettings);
  server.handle(getWrappedStatsRpc, async (input, { paseo }) => {
    let selfServerId: string | null = null;
    let selfLabel = os.hostname();
    const onlineRemotes: Array<{ serverId: string; label: string }> = [];

    try {
      const dir = await paseo.hosts.list();
      selfServerId = dir.self.serverId;
      selfLabel = dir.self.label || selfLabel;
      for (const h of dir.hosts) {
        if (h.enabled && h.status === "online" && h.serverId && h.serverId !== selfServerId) {
          onlineRemotes.push({
            serverId: h.serverId,
            label: h.label || h.serverId.slice(0, 12),
          });
        }
      }
    } catch (err) {
      console.error("[paseo-wrapped] failed to list connected hosts:", err);
    }

    const localData = readLocalHostData(selfServerId, selfLabel);
    const { events: tokenEvents, sources: tokenSources } = readLocalTokenEvents();
    const datasets = [localData];

    if (input.scope === "all" && onlineRemotes.length > 0) {
      const remoteDatasets = await fetchAllOnlineRemoteHosts(paseo, onlineRemotes);
      datasets.push(...remoteDatasets);
    }

    return aggregateWrappedStats({
      datasets,
      tokenEvents,
      tokenSources,
      scope: input.scope,
      range: input.range,
      month: input.month,
      timezoneOffsetMinutes: input.timezoneOffsetMinutes,
      hostLabel: selfLabel,
      selfServerId,
      connectedOnlineHosts: onlineRemotes.length,
    });
  });

  return () => {};
}
