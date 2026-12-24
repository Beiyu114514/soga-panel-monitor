import { Suspense } from "react";
import type { Metadata } from "next";
import { AwarenessView } from "@/components/awareness/awareness-view";
import { PageSkeleton } from "@/components/shared/states";

export const metadata: Metadata = { title: "态势感知" };

export default function AwarenessPage() {
  return (
    <Suspense fallback={<PageSkeleton rows={2} />}>
      <AwarenessView />
    </Suspense>
  );
}
