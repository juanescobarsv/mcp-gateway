"use client";

import { PageBody, PageHeader } from "@/components/ui/page-header";
import { buttonClass, ErrorState } from "@/components/ui/states";

export default function AppError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <PageBody>
      <PageHeader title="Error" meta="This page failed to render" />
      <ErrorState
        title="Something went wrong"
        action={
          <button type="button" onClick={() => retry()} className={buttonClass("primary")}>
            Try again
          </button>
        }
      >
        Retry, or reload the page.
      </ErrorState>
    </PageBody>
  );
}
