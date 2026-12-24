import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { NodeDetailView } from "@/components/nodes/node-detail-view";

export const metadata: Metadata = { title: "节点详情" };

export default async function NodeDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const nodeId = Number(id);
  if (!Number.isInteger(nodeId) || nodeId <= 0) notFound();
  return <NodeDetailView id={nodeId} />;
}
