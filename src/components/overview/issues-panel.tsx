import Link from "next/link";
import { AlertTriangle, ArrowRight, CircleCheck, Info, OctagonAlert } from "lucide-react";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import type { Issue, IssueSeverity } from "@/lib/shared/health";
import { cn } from "@/lib/utils";

const severityMeta: Record<
  IssueSeverity,
  { icon: React.ElementType; iconClass: string; badgeClass: string; label: string }
> = {
  critical: { icon: OctagonAlert, iconClass: "text-critical", badgeClass: "bg-critical/12 text-foreground", label: "严重" },
  warning: { icon: AlertTriangle, iconClass: "text-warning", badgeClass: "bg-warning/16 text-foreground", label: "警告" },
  info: { icon: Info, iconClass: "text-muted-foreground", badgeClass: "bg-muted text-muted-foreground", label: "提示" },
};

export function IssuesPanel({
  issues,
  limit = 6,
  title = "需要关注",
  viewAllHref = "/nodes?filter=attention",
  className,
  emptyText = "没有离线、异常或越过阈值的节点",
  emptyHint,
}: {
  issues: Issue[];
  limit?: number;
  title?: string;
  viewAllHref?: string;
  className?: string;
  emptyText?: string;
  emptyHint?: string;
}) {
  const critical = issues.filter((i) => i.severity === "critical").length;
  const warning = issues.filter((i) => i.severity === "warning").length;
  const info = issues.filter((i) => i.severity === "info").length;
  const shown = issues.slice(0, limit);

  return (
    <Card className={cn("gap-3", className)}>
      <CardHeader className="gap-1">
        <CardTitle className="flex items-center gap-2 text-sm font-medium">
          {title}
          {issues.length > 0 && (
            <Badge variant={critical > 0 ? "destructive" : "secondary"} className="h-5 px-1.5 text-[11px] font-medium tnum">
              {issues.length}
            </Badge>
          )}
        </CardTitle>
        <CardDescription className="text-xs">
          {issues.length === 0
            ? (emptyHint ?? "所有节点均在阈值内")
            : `${critical} 项严重 · ${warning} 项警告${info > 0 ? ` · ${info} 项提示` : ""} · 按严重程度排序`}
        </CardDescription>
        {issues.length > limit && (
          <CardAction>
            <Link
              href={viewAllHref}
              className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
            >
              全部 {issues.length} 项 <ArrowRight className="size-3" />
            </Link>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="px-0">
        {shown.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
            <div className="flex size-9 items-center justify-center rounded-full bg-good/10">
              <CircleCheck className="size-4 text-good" />
            </div>
            <p className="text-xs text-muted-foreground">{emptyText}</p>
          </div>
        ) : (
          <ul className="divide-y divide-border/70">
            {shown.map((issue) => {
              const meta = severityMeta[issue.severity];
              const Icon = meta.icon;
              const body = (
                <div className="flex items-start gap-2.5 px-4 py-2.5">
                  <Icon className={cn("mt-0.5 size-4 shrink-0", meta.iconClass)} aria-hidden />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className={cn("shrink-0 rounded px-1 py-px text-[9px] font-medium", meta.badgeClass)}>
                        {meta.label}
                      </span>
                      <p className="truncate text-[13px] font-medium leading-tight">{issue.title}</p>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground">{issue.detail}</p>
                  </div>
                </div>
              );
              return (
                <li key={issue.id}>
                  {issue.href ? (
                    <Link href={issue.href} className="block transition-colors hover:bg-muted/50">
                      {body}
                    </Link>
                  ) : (
                    body
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
