import { Suspense } from "react";
import type { Metadata } from "next";
import { AccessView } from "@/components/access/access-view";
import { PageSkeleton } from "@/components/shared/states";

export const metadata: Metadata = { title: "访问分析" };

export default function AccessPage() {
  return (
    <Suspense fallback={<PageSkeleton rows={2} />}>
      <AccessView />
    </Suspense>
  );
}
