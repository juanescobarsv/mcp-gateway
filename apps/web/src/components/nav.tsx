"use client";

import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Kbd } from "@/components/ui/kbd";
import { ThemeToggle } from "@/components/shell/theme-toggle";
import { GoShortcuts } from "@/components/shell/go-shortcuts";
import { APP_NAME } from "@/lib/version";

export const NAV_LINKS = [
  { href: "/calls", label: "Calls", key: "c" },
  { href: "/approvals", label: "Approvals", key: "a" },
  { href: "/policies", label: "Policies", key: "p" },
  { href: "/audit", label: "Audit", key: "u" },
  { href: "/redactions", label: "Redactions", key: "r" },
] as const;

export function isActive(href: string, pathname: string | null): boolean {
  if (pathname === null) return false;
  return pathname === href || pathname.startsWith(`${href}/`);
}

function NavList({ pathname }: { pathname: string | null }) {
  return (
    <ul className="flex gap-1 md:flex-col">
      {NAV_LINKS.map((l) => {
        const on = isActive(l.href, pathname);
        return (
          <li key={l.href}>
            <Link
              href={l.href}
              aria-current={on ? "page" : undefined}
              aria-keyshortcuts={`g ${l.key}`}
              className={`relative flex min-h-11 items-center justify-between gap-3 rounded-control px-3 text-sm md:min-h-8 md:px-2 ${
                on
                  ? "bg-raised font-medium text-fg before:absolute before:inset-y-1 before:left-0 before:w-0.5 before:rounded-full before:bg-accent"
                  : "text-fg-2 hover:bg-raised hover:text-fg"
              }`}
            >
              {l.label}
              <span className="hidden gap-0.5 md:flex" aria-hidden="true">
                <Kbd>G</Kbd>
                <Kbd>{l.key.toUpperCase()}</Kbd>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function ActiveNavList() {
  return <NavList pathname={usePathname()} />;
}

export function Nav({ operator }: { operator: ReactNode }) {
  return (
    <header className="border-b border-line bg-surface md:sticky md:top-0 md:flex md:h-dvh md:w-[208px] md:flex-col md:border-b-0">
      <div className="flex items-center justify-between gap-2 px-4 py-2 md:px-3 md:pt-4 md:pb-3">
        <Link
          href="/calls"
          className="flex min-h-11 items-center gap-2 rounded-control px-1 text-sm font-semibold md:min-h-0"
        >
          <span
            aria-hidden="true"
            className="grid size-5 place-items-center rounded-tag bg-fg font-mono text-2xs font-bold text-bg"
          >
            GW
          </span>
          {APP_NAME}
        </Link>
        <div className="md:hidden">
          <ThemeToggle />
        </div>
      </div>
      <nav aria-label="Main" className="px-2 pb-2 md:flex-1">
        <Suspense fallback={<NavList pathname={null} />}>
          <ActiveNavList />
        </Suspense>
      </nav>
      <div className="hidden flex-col gap-3 border-t border-line px-3 py-3 md:flex">
        <ThemeToggle />
        {operator}
      </div>
      <GoShortcuts links={NAV_LINKS} />
    </header>
  );
}
