export type Tone = "good" | "warning" | "serious" | "critical" | "neutral" | "accent";

const TONE_TEXT: Record<Tone, string> = {
  good: "text-good-fg",
  warning: "text-warning-fg",
  serious: "text-serious-fg",
  critical: "text-critical-fg",
  neutral: "text-fg-2",
  accent: "text-accent",
};

/** Status: an icon plus a text label, colored by tone. Never color alone. `boxed` adds a hairline tag. */
export function StatusPill({
  tone,
  icon,
  label,
  boxed = false,
}: {
  tone: Tone;
  icon: string;
  label: string;
  boxed?: boolean;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap ${TONE_TEXT[tone]} ${
        boxed ? "rounded-tag border border-line px-1.5 py-px" : ""
      }`}
    >
      <span aria-hidden="true">{icon}</span>
      {label}
    </span>
  );
}

/** Neutral hairline tag for categories, models and sources (text only, no status meaning). */
export function Tag({ children }: { children: string }) {
  return (
    <span className="inline-flex items-center rounded-tag border border-line-strong px-1.5 py-px text-2xs whitespace-nowrap text-fg-2">
      {children}
    </span>
  );
}
