import { Suspense } from "react";
import { connection } from "next/server";
import { DEMO_BANNER, isDemo } from "@/lib/demo";

async function Banner() {
  await connection();
  if (!isDemo()) return null;
  return (
    <div
      role="note"
      data-testid="demo-banner"
      className="sticky top-0 z-50 bg-accent px-3 py-1.5 text-center text-xs font-medium text-on-accent"
    >
      {DEMO_BANNER}
    </div>
  );
}

export function DemoBanner() {
  return (
    <Suspense fallback={null}>
      <Banner />
    </Suspense>
  );
}
