import type { ReactNode } from "react";
import { PageBody, PageHeader } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/states";
import { StatusPill } from "@/components/ui/status-pill";

export function StubPage({
  title,
  meta,
  empty,
  children,
}: {
  title: string;
  meta: string;
  empty: string;
  children: ReactNode;
}) {
  return (
    <PageBody>
      <PageHeader
        title={title}
        meta={meta}
        badge={<StatusPill tone="neutral" icon="◇" label="Sample data" boxed />}
      />
      <EmptyState title={empty}>{children}</EmptyState>
    </PageBody>
  );
}
