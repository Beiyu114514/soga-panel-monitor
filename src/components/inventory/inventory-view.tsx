"use client";

import { Check, Minus, ShieldCheck } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState, ErrorState, PageHeader, PageSkeleton, WarningsAlert } from "@/components/shared/states";
import { useInventory } from "@/lib/client/hooks";
import { formatDateTime } from "@/lib/shared/format";
import { cn } from "@/lib/utils";

function TabCount({ n }: { n: number }) {
  return <span className="ml-1 text-[11px] text-muted-foreground tnum">{n}</span>;
}

export function InventoryView() {
  const { data, isError, error, refetch } = useInventory();

  if (!data && !isError) return <PageSkeleton rows={1} />;
  if (!data && isError) {
    return (
      <>
        <PageHeader title="资源清单" description="配置、证书、版本、Docker 服务与节点分组（只读）" />
        <ErrorState message={error instanceof Error ? error.message : "无法加载资源清单"} onRetry={() => refetch()} />
      </>
    );
  }
  if (!data) return null;

  return (
    <>
      <PageHeader
        title="资源清单"
        description="只读清点面板里的配置、证书、版本、Docker 服务和节点分组；配置中的密钥类字段已在服务端脱敏。"
        actions={
          <Badge variant="outline" className="h-7 gap-1.5 px-2.5 text-xs font-normal text-muted-foreground">
            <ShieldCheck className="size-3.5" /> 只读快照
          </Badge>
        }
      />

      <WarningsAlert warnings={data.warnings ?? []} className="mb-4" />

      <Tabs defaultValue="confs" className="gap-4">
        <div>
          <TabsList className="flex h-auto w-full flex-wrap justify-start gap-0.5 sm:inline-flex sm:w-fit sm:flex-nowrap [&_[data-slot=tabs-trigger]]:flex-none sm:[&_[data-slot=tabs-trigger]]:flex-1">
            <TabsTrigger value="confs" className="px-2.5 text-xs sm:text-sm">
              配置 <TabCount n={data.confs.length} />
            </TabsTrigger>
            <TabsTrigger value="certs" className="px-2.5 text-xs sm:text-sm">
              证书 <TabCount n={data.certs.length} />
            </TabsTrigger>
            <TabsTrigger value="versions" className="px-2.5 text-xs sm:text-sm">
              版本 <TabCount n={data.versions.length} />
            </TabsTrigger>
            <TabsTrigger value="stacks" className="px-2.5 text-xs sm:text-sm">
              Docker 服务 <TabCount n={data.stacks.length} />
            </TabsTrigger>
            <TabsTrigger value="groups" className="px-2.5 text-xs sm:text-sm">
              节点分组 <TabCount n={data.groups.length} />
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="confs" className="grid gap-4">
          {data.confs.length === 0 ? (
            <Card>
              <EmptyState title="还没有可复用配置" description="在 soga 面板中创建配置后会显示在这里。" />
            </Card>
          ) : (
            data.confs.map((conf) => (
              <Card key={conf.id} className="gap-4">
                <CardHeader className="gap-1">
                  <CardTitle className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    {conf.name}
                    <Badge variant="secondary" className="h-5 px-1.5 text-[11px] font-normal tnum">
                      #{conf.id}
                    </Badge>
                    <Badge variant="outline" className="h-5 px-1.5 text-[11px] font-normal tnum">
                      被 {conf.refCount} 个实例引用
                    </Badge>
                    {conf.certId > 0 && (
                      <Badge variant="outline" className="h-5 px-1.5 text-[11px] font-normal tnum">
                        证书 #{conf.certId}
                      </Badge>
                    )}
                  </CardTitle>
                  <CardDescription className="text-xs">配置项按 key=value 展示；密钥类值已替换为脱敏占位。</CardDescription>
                </CardHeader>
                <CardContent className="grid gap-4 lg:grid-cols-5">
                  <div className="lg:col-span-3">
                    <p className="mb-2 text-xs font-medium text-muted-foreground">配置项</p>
                    <div className="overflow-hidden rounded-lg border border-border">
                      <table className="w-full table-fixed text-xs">
                        <tbody>
                          {conf.lines.map((line, i) => (
                            <tr key={`${line.key}-${i}`} className="border-b border-border/60 last:border-0">
                              <td className="w-[42%] break-all px-3 py-1.5 align-top font-mono text-[11px] text-muted-foreground">
                                {line.key || "—"}
                              </td>
                              <td className="break-all px-3 py-1.5 align-top font-mono text-[11px]">
                                {line.masked ? (
                                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                                    <span className="tracking-widest">••••••••</span>
                                    <Badge variant="outline" className="h-4 px-1 text-[9px] font-normal">
                                      已脱敏
                                    </Badge>
                                  </span>
                                ) : (
                                  line.value || <span className="text-muted-foreground">（空）</span>
                                )}
                              </td>
                            </tr>
                          ))}
                          {conf.lines.length === 0 && (
                            <tr>
                              <td className="px-3 py-3 text-muted-foreground">配置内容为空</td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                  <div className="grid content-start gap-4 lg:col-span-2">
                    <div>
                      <p className="mb-2 text-xs font-medium text-muted-foreground">启用的配置段</p>
                      <div className="flex flex-wrap gap-1.5">
                        {conf.flags.map((f) => (
                          <Badge
                            key={f.label}
                            variant={f.enabled ? "secondary" : "outline"}
                            className={cn("h-5 gap-1 px-1.5 text-[11px] font-normal", !f.enabled && "text-muted-foreground")}
                          >
                            {f.enabled ? <Check className="size-3" /> : <Minus className="size-3" />}
                            {f.label}
                          </Badge>
                        ))}
                      </div>
                    </div>
                    <div>
                      <p className="mb-2 text-xs font-medium text-muted-foreground">
                        引用该配置的实例（{conf.instances.length}）
                      </p>
                      {conf.instances.length === 0 ? (
                        <p className="text-xs text-muted-foreground">暂无实例引用</p>
                      ) : (
                        <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto pr-1">
                          {conf.instances.map((inst) => (
                            <Badge key={inst.id} variant="outline" className="h-5 px-1.5 text-[11px] font-normal">
                              {inst.nodeName}
                              <span className="ml-1 text-muted-foreground">/ {inst.name}</span>
                            </Badge>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </TabsContent>

        <TabsContent value="certs">
          <Card className="gap-0">
            {data.certs.length === 0 ? (
              <EmptyState
                title="没有登记 TLS 证书"
                description="证书域名、到期时间和自动续期状态会显示在这里；证书内容与私钥不会返回给浏览器。"
              />
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="pl-4 text-xs font-medium text-muted-foreground">域名</TableHead>
                      <TableHead className="text-xs font-medium text-muted-foreground">到期时间</TableHead>
                      <TableHead className="text-xs font-medium text-muted-foreground">自动续期</TableHead>
                      <TableHead className="text-xs font-medium text-muted-foreground">DNS 服务商</TableHead>
                      <TableHead className="pr-4 text-right text-xs font-medium text-muted-foreground">引用</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.certs.map((c) => (
                      <TableRow key={c.id}>
                        <TableCell className="pl-4 text-xs font-medium">{c.domain || "—"}</TableCell>
                        <TableCell className="text-xs tnum">{c.expiryTime ? formatDateTime(c.expiryTime) : "—"}</TableCell>
                        <TableCell className="text-xs">{c.autoRenew ? "开启" : "关闭"}</TableCell>
                        <TableCell className="text-xs">{c.provider || "—"}</TableCell>
                        <TableCell className="pr-4 text-right text-xs tnum">{c.instances} 个实例</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </Card>
        </TabsContent>

        <TabsContent value="versions">
          <Card className="gap-0">
            {data.versions.length === 0 ? (
              <EmptyState title="没有登记 soga 版本" />
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="pl-4 text-xs font-medium text-muted-foreground">名称</TableHead>
                      <TableHead className="text-xs font-medium text-muted-foreground">版本</TableHead>
                      <TableHead className="text-xs font-medium text-muted-foreground">来源</TableHead>
                      <TableHead className="pr-4 text-right text-xs font-medium text-muted-foreground">固定使用的实例</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.versions.map((v) => (
                      <TableRow key={v.id}>
                        <TableCell className="pl-4 text-xs font-medium">
                          {v.name} <span className="ml-1 text-muted-foreground tnum">#{v.id}</span>
                        </TableCell>
                        <TableCell className="font-mono text-xs">{v.version || "—"}</TableCell>
                        <TableCell className="text-xs">{v.type === "online" ? "在线下载" : "离线安装包"}</TableCell>
                        <TableCell className="pr-4 text-right text-xs tnum">{v.refCount}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </Card>
        </TabsContent>

        <TabsContent value="stacks">
          {data.stacks.length === 0 ? (
            <Card>
              <EmptyState title="没有 Docker 服务" description="面板中登记的 compose 服务会显示在这里，包括每台机器的部署状态。" />
            </Card>
          ) : (
            <div className="grid gap-4">
              {data.stacks.map((s) => (
                <Card key={s.id} className="gap-3">
                  <CardHeader className="gap-1">
                    <CardTitle className="flex flex-wrap items-center gap-2 text-sm font-medium">
                      {s.name}
                      <Badge variant="secondary" className="h-5 px-1.5 text-[11px] font-normal tnum">
                        #{s.id}
                      </Badge>
                      <Badge variant={s.stopped ? "outline" : "secondary"} className="h-5 px-1.5 text-[11px] font-normal">
                        {s.stopped ? "已停止" : "运行中"}
                      </Badge>
                    </CardTitle>
                    <CardDescription className="text-xs">
                      {s.images.length ? s.images.join(" · ") : "未解析到镜像"}
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {s.machines.length === 0 ? (
                      <p className="text-xs text-muted-foreground">没有部署目标</p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {s.machines.map((m) => (
                          <Badge key={m.node_id} variant="outline" className="h-5 px-1.5 text-[11px] font-normal">
                            节点 #{m.node_id} · {m.state}
                            {m.message ? <span className="ml-1 text-muted-foreground">{m.message}</span> : null}
                          </Badge>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="groups">
          <Card className="gap-0">
            {data.groups.length === 0 ? (
              <EmptyState
                title="尚未创建节点分组"
                description="创建分组后，面板可以按分组筛选节点；当前监控台按节点逐个选择。"
              />
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="pl-4 text-xs font-medium text-muted-foreground">分组</TableHead>
                      <TableHead className="text-xs font-medium text-muted-foreground">ID</TableHead>
                      <TableHead className="pr-4 text-right text-xs font-medium text-muted-foreground">排序</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.groups.map((g) => (
                      <TableRow key={g.id}>
                        <TableCell className="pl-4 text-xs font-medium">{g.name}</TableCell>
                        <TableCell className="text-xs tnum">#{g.id}</TableCell>
                        <TableCell className="pr-4 text-right text-xs tnum">{g.sort}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </Card>
        </TabsContent>
      </Tabs>

      <p className="mt-4 px-1 text-[11px] leading-relaxed text-muted-foreground">
        清单来自 <code className="font-mono">conf.list / conf.get / cert.list / version.list / stack.list / node_group.list</code>，服务端缓存
        5 分钟。任何新增、修改、删除类工具都没有接入。
      </p>
    </>
  );
}
