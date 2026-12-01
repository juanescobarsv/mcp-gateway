import { Suspense } from "react";
import Link from "next/link";
import { RedactionLoader } from "@/components/redactions/loaders";
import { PageBody, PageHeader } from "@/components/ui/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { buttonClass } from "@/components/ui/states";

export default function RedactionPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <PageBody>
      <PageHeader
        title="Tool result"
        meta="Redacted output, counts and fingerprint"
        actions={
          <Link href="/redactions" className={buttonClass()}>
            All results
          </Link>
        }
      />
      <Suspense fallback={<Skeleton label="Loading tool result" className="h-64" />}>
        <RedactionLoader params={params} />
      </Suspense>
    </PageBody>
  );
}
