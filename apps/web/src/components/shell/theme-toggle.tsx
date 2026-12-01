"use client";

import { useSyncExternalStore } from "react";
import { applyThemePref, parseThemePref, type ThemePref } from "./theme";

const OPTIONS: { value: ThemePref; label: string; icon: string }[] = [
  { value: "system", label: "Auto", icon: "◐" },
  { value: "light", label: "Light", icon: "○" },
  { value: "dark", label: "Dark", icon: "●" },
];

const listeners = new Set<() => void>();
function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
const getSnapshot = (): ThemePref => parseThemePref(document.documentElement.dataset.theme);
const getServerSnapshot = (): ThemePref => "system";

/** Auto / Light / Dark. Auto follows the operating system (prefers-color-scheme). */
export function ThemeToggle() {
  const pref = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return (
    <div
      role="group"
      aria-label="Color theme"
      className="inline-flex rounded-control border border-line bg-bg p-0.5"
    >
      {OPTIONS.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={pref === o.value}
          onClick={() => {
            applyThemePref(o.value);
            listeners.forEach((l) => l());
          }}
          className={`flex min-h-9 items-center gap-1 rounded-tag px-2 text-2xs md:min-h-6 ${
            pref === o.value ? "bg-raised font-medium text-fg" : "text-fg-2 hover:text-fg"
          }`}
        >
          <span aria-hidden="true">{o.icon}</span>
          {o.label}
        </button>
      ))}
    </div>
  );
}
