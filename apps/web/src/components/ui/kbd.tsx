import type { ReactNode } from "react";

/** Keyboard key hint. Decorative by default: pair it with `aria-keyshortcuts` on the control. */
export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-grid min-w-4 place-items-center rounded-tag border border-line px-1 font-mono text-2xs leading-4 text-fg-3">
      {children}
    </kbd>
  );
}
