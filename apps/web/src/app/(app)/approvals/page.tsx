import type { Metadata } from "next";

import { Suspense } from "react";
import { ApprovalsLoader } from "@/components/approvals/loaders";
import { PageBody, PageHeader } from "@/components/ui/page-header";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Approvals" };

export default function ApprovalsPage() {
  return (
    <PageBody>
      <PageHeader title="Approvals" meta="Risky calls held for a human decision" />
      <Suspense fallback={<Skeleton label="Loading approvals" className="h-48" />}>
        <ApprovalsLoader />
      </Suspense>
    </PageBody>
  );
}
