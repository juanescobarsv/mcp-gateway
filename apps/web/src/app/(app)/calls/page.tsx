import type { Metadata } from "next";

import { Suspense } from "react";
import { CallsFeed } from "@/components/calls/calls-feed";
import { PageBody, PageHeader } from "@/components/ui/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { listLatestCalls } from "@/lib/audit-queries";
import { requireOperator } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { isDemo } from "@/lib/demo";

async function CallsContent() {
  await requireOperator();
  const initial = await listLatestCalls(getDb()).catch(() => null);
  if (!initial) {
    return (
      <ErrorState title="Calls unavailable">
        The database did not answer. Reload to retry.
      </ErrorState>
    );
  }
  return <CallsFeed initial={initial} live={!isDemo()} />;
}

export const metadata: Metadata = { title: "Calls" };

export default function CallsPage() {
  return (
    <PageBody>
      <PageHeader
        title="Calls"
        meta={
          isDemo()
            ? "Recorded tool calls from the scripted sample flows"
            : "Live tool calls through the gateway, refreshed every 2 seconds"
        }
      />
      <Suspense fallback={<Skeleton label="Loading calls" className="h-96" />}>
        <CallsContent />
      </Suspense>
    </PageBody>
  );
}
