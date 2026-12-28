import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { messages } from "./client/translations";
import { WrappedScreen } from "./client/wrapped-screen";

function WrappedSidebarItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return (
    <SidebarRow
      icon="BarChart3"
      active={currentScreen?.screenId === "wrapped"}
      onPress={() => openScreen({ screenId: "wrapped" })}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  const stopScreen = client.addScreen({
    id: "wrapped",
    title: messages.message("screenTitle"),
    Component: WrappedScreen,
  });
  const stopSidebar = client.addSidebarHeaderItem({
    id: "wrapped",
    title: messages.message("sidebarTitle"),
    Component: WrappedSidebarItem,
  });
  const stopCommand = client.addCommandCenterItem({
    id: "open-wrapped",
    title: messages.message("commandTitle"),
    icon: "BarChart3",
    context: "global",
    keywords: ["wrapped", "stats", "usage", "analytics", "统计"],
    onSelect({ openScreen }) {
      openScreen({ screenId: "wrapped" });
    },
  });

  return () => {
    stopCommand();
    stopSidebar();
    stopScreen();
  };
}
