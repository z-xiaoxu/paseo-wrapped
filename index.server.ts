import os from "node:os";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { aggregateWrappedStats } from "./server/aggregator";
import { readLocalHostData } from "./server/local-store";
import { readLocalTokenEvents } from "./server/token-store";
import { getWrappedStatsRpc, wrappedPrefsSettings } from "./shared/stats";

export default function contribute(server: PluginServerContext) {
  server.registerSettings(wrappedPrefsSettings);

  server.handle(getWrappedStatsRpc, async (input, { paseo }) => {
    let selfServerId: string | null = null;
    let selfLabel = os.hostname();

    try {
      const dir = await paseo.hosts.list();
      selfServerId = dir.self.serverId;
      selfLabel = dir.self.label || selfLabel;
    } catch {
      // Fall back to os.hostname() if host directory is unavailable
    }

    const localData = readLocalHostData(selfServerId, selfLabel);
    const { events: tokenEvents, sources: tokenSources } = readLocalTokenEvents();

    return aggregateWrappedStats({
      datasets: [localData],
      tokenEvents,
      tokenSources,
      range: input.range,
      month: input.month,
      timezoneOffsetMinutes: input.timezoneOffsetMinutes,
      hostLabel: selfLabel,
      selfServerId,
    });
  });

  return () => {};
}
