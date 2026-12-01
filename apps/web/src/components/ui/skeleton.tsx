/**
 * Loading placeholder announced as a status. Give it the loaded layout's size (`className`) so the swap
 * causes no layout shift. The pulse is color only and stops under reduced motion.
 */
export function Skeleton({ label, className = "h-32" }: { label: string; className?: string }) {
  return (
    <div
      role="status"
      aria-label={label}
      className={`animate-pulse rounded-panel border border-line bg-surface ${className}`}
    />
  );
}
