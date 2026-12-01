import type { ReactNode } from "react";

/** Designed empty state: a dashed panel with a title, one line of help and an optional action. */
export function EmptyState({
  title,
  children,
  action,
  testId,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  testId?: string;
}) {
  return (
    <div
      role="status"
      data-testid={testId}
      className="flex flex-col items-start gap-1 rounded-panel border border-dashed border-line-strong bg-surface px-4 py-5 text-sm"
    >
      <p className="font-medium text-fg">{title}</p>
      {children ? <div className="text-fg-2">{children}</div> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

/** Error state: icon plus label, never color alone. Copy is fixed by the caller; raw errors are never shown. */
export function ErrorState({
  title,
  children,
  action,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div
      role="alert"
      className="flex flex-col items-start gap-1 rounded-panel border border-line bg-surface px-4 py-4 text-sm"
    >
      <p className="flex items-center gap-1.5 font-medium text-critical-fg">
        <span aria-hidden="true">✕</span>
        {title}
      </p>
      {children ? <div className="text-fg-2">{children}</div> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

const BUTTON_BASE =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-control px-3 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-60 md:min-h-8";

/** Button classes: `primary` = accent fill, `secondary` = hairline. Shared by buttons and links. */
export function buttonClass(variant: "primary" | "secondary" = "secondary"): string {
  return variant === "primary"
    ? `${BUTTON_BASE} bg-accent text-on-accent hover:opacity-90`
    : `${BUTTON_BASE} border border-line-strong bg-surface text-fg hover:bg-raised`;
}
