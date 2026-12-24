export type NavItem = {
  href: string;
  label: string;
  icon: "gauge" | "radar" | "server" | "activity" | "boxes" | "settings";
  description: string;
};

export const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "总览", icon: "gauge", description: "集群健康与实时吞吐" },
  { href: "/awareness", label: "态势感知", icon: "radar", description: "本地历史 · 用户风险与追踪域名" },
  { href: "/nodes", label: "节点", icon: "server", description: "节点与实例状态" },
  { href: "/access", label: "访问分析", icon: "activity", description: "连接、主机与流量" },
  { href: "/inventory", label: "资源清单", icon: "boxes", description: "配置、证书、版本" },
  { href: "/settings", label: "设置", icon: "settings", description: "数据源、存储与阈值" },
];

export function activeNav(pathname: string): NavItem {
  const hit = NAV_ITEMS.find((item) => item.href !== "/" && pathname.startsWith(item.href));
  return hit ?? NAV_ITEMS[0];
}
