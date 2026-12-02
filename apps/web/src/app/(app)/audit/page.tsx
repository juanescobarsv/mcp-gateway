import type { Metadata } from "next";

import { Suspense } from "react";
import { z } from "zod";
import { AuditTable, auditHref } from "@/components/audit/audit-table";
import { EventDetail } from "@/components/audit/event-detail";
import { VerifyPanel } from "@/components/audit/verify-panel";
import { PageBody, PageHeader } from "@/components/ui/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { buttonClass, ErrorState } from "@/components/ui/states";
import { isDemo } from "@/lib/demo";
import { verifyAuditChain } from "@/lib/audit-actions";
import { listAuditPage } from "@/lib/audit-queries";
import { requireOperator } from "@/lib/auth";
import { getDb } from "@/lib/db";
import Link from "next/link";

const SeqParam = z.coerce.number().int().positive().optional().catch(undefined);

async function AuditContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireOperator();
  const params = await searchParams;
  const before = SeqParam.parse(params.before) ?? null;
  const event = SeqParam.parse(params.event) ?? null;
  const page = await listAuditPage(getDb(), before ?? undefined).catch(() => null);
  if (!page) {
    return (
      <ErrorState
        title="Audit log unavailable"
        action={
          <Link href={auditHref({ before })} className={buttonClass()}>
            Retry
          </Link>
        }
      >
        The database did not answer.
      </ErrorState>
    );
  }
  const selected = page.events.find((e) => e.seq === event);
  return (
    <>
      <VerifyPanel verify={verifyAuditChain} viaApi={isDemo()} />
      {selected ? (
        <EventDetail
          event={selected}
          actions={
            <Link href={auditHref({ before })} className={buttonClass()}>
              Close
            </Link>
          }
        />
      ) : null}
      <AuditTable
        events={page.events}
        before={before}
        nextBefore={page.nextBefore}
        selected={selected?.seq ?? null}
      />
    </>
  );
}

export const metadata: Metadata = { title: "Audit" };

export default function AuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <PageBody>
      <PageHeader title="Audit" meta="Hash-chained record of every decision" />
      <Suspense fallback={<Skeleton label="Loading audit events" className="h-96" />}>
        <AuditContent searchParams={searchParams} />
      </Suspense>
    </PageBody>
  );
}
