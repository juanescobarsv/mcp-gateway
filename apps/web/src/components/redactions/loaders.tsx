import { notFound } from "next/navigation";
import { z } from "zod";
import { ErrorState } from "@/components/ui/states";
import { requireOperator } from "@/lib/auth";
import { getDb } from "@/lib/db";
import {
  getRedaction,
  listRedactions,
  type RedactionDetail,
  type RedactionSummary,
} from "@/lib/redactions";
import { RedactionDetailView } from "./redaction-detail";
import { RedactionList } from "./redaction-list";

export async function RedactionsLoader() {
  await requireOperator();
  let rows: RedactionSummary[];
  try {
    rows = await listRedactions(getDb());
  } catch {
    return <ErrorState title="Could not load tool results">Try again in a moment.</ErrorState>;
  }
  return <RedactionList rows={rows} />;
}

export async function RedactionLoader({ params }: { params: Promise<{ id: string }> }) {
  await requireOperator();
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  let result: RedactionDetail | null;
  try {
    result = await getRedaction(getDb(), id.data);
  } catch {
    return <ErrorState title="Could not load this result">Try again in a moment.</ErrorState>;
  }
  if (!result) notFound();
  return <RedactionDetailView result={result} />;
}
