import { useId, type ReactNode } from "react";

/**
 * Hairline panel with a 36 px header. The title is an h2 that labels the section, so every panel is
 * a named region for screen readers. `flush` drops body padding for tables and lists.
 */
export function Panel({
  title,
  meta,
  actions,
  children,
  flush = false,
  className = "",
  testId,
}: {
  title: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  flush?: boolean;
  className?: string;
  testId?: string;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      data-testid={testId}
      className={`flex min-w-0 flex-col rounded-panel border border-line bg-surface ${className}`}
    >
      <header className="flex min-h-9 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-line px-3 py-1.5">
        <h2 id={id} className="text-sm font-medium text-fg">
          {title}
        </h2>
        {meta || actions ? (
          <div className="flex items-center gap-2 text-xs text-fg-2">
            {meta}
            {actions}
          </div>
        ) : null}
      </header>
      <div className={flush ? "min-w-0" : "min-w-0 p-3"}>{children}</div>
    </section>
  );
}
