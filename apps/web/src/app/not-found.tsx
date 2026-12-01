import Link from "next/link";
import { PageBody, PageHeader } from "@/components/ui/page-header";
import { buttonClass, EmptyState } from "@/components/ui/states";

export default function NotFound() {
  return (
    <PageBody>
      <PageHeader title="Page not found" meta="Error 404" />
      <EmptyState
        title="Nothing lives at this address"
        action={
          <Link href="/calls" className={buttonClass("primary")}>
            Back to calls
          </Link>
        }
      >
        The page was moved or never existed.
      </EmptyState>
    </PageBody>
  );
}
