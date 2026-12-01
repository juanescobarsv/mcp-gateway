import type { Metadata } from "next";

import { Suspense } from "react";
import { RedactionsLoader } from "@/components/redactions/loaders";
import { PageBody, PageHeader } from "@/components/ui/page-header";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Redactions" };

export default function RedactionsPage() {
  return (
    <PageBody>
      <PageHeader title="Redactions" meta="PII counts and injection verdicts per tool result" />
      <Suspense fallback={<Skeleton label="Loading tool results" className="h-48" />}>
        <RedactionsLoader />
      </Suspense>
    </PageBody>
  );
}
