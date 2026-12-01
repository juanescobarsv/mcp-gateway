import type { ReactNode } from "react";
import { Nav } from "@/components/nav";
import { OperatorBadge } from "@/components/shell/operator-badge";

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh md:grid md:grid-cols-[208px_minmax(0,1fr)]">
      <a
        href="#content"
        className="sr-only rounded-control bg-accent px-3 py-2 text-on-accent focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50"
      >
        Skip to content
      </a>
      <div className="md:border-r md:border-line md:bg-surface">
        <Nav operator={<OperatorBadge />} />
      </div>
      <div id="content" tabIndex={-1} className="flex min-w-0 flex-col outline-none">
        {children}
      </div>
    </div>
  );
}
