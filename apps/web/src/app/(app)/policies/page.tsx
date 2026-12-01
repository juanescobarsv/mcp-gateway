import type { Metadata } from "next";

import { Suspense } from "react";
import { PoliciesLoader } from "@/components/policies/loaders";
import { PageBody, PageHeader } from "@/components/ui/page-header";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Policies" };

export default function PoliciesPage() {
  return (
    <PageBody>
      <PageHeader title="Policies" meta="Per-role tool policy" />
      <Suspense fallback={<Skeleton label="Loading policy" className="h-48" />}>
        <PoliciesLoader />
      </Suspense>
    </PageBody>
  );
}
