import { Activity, Boxes, Gauge, Radar, Server, Settings, type LucideIcon } from "lucide-react";
import type { NavItem } from "@/components/shell/nav";

export const NAV_ICONS: Record<NavItem["icon"], LucideIcon> = {
  gauge: Gauge,
  radar: Radar,
  server: Server,
  activity: Activity,
  boxes: Boxes,
  settings: Settings,
};
