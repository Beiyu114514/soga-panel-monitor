import { Suspense } from "react";
import type { Metadata } from "next";
import { NodesView } from "@/components/nodes/nodes-view";
import { PageSkeleton } from "@/components/shared/states";

export const metadata: Metadata = { title: "节点" };

export default function NodesPage() {
  return (
    <Suspense fallback={<PageSkeleton rows={2} />}>
      <NodesView />
    </Suspense>
  );
}
