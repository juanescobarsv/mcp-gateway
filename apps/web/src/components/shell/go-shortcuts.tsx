"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** True when a key press belongs to a form control or editable text and must not trigger shortcuts. */
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

/**
 * "g" then a letter (within 1 s) navigates, like the hints in the sidebar. Ignored while typing or
 * with a modifier held, so it never steals browser or screen-reader keys.
 */
export function GoShortcuts({ links }: { links: readonly { href: string; key: string }[] }) {
  const router = useRouter();
  useEffect(() => {
    let armedAt = 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) {
        return;
      }
      const key = e.key.toLowerCase();
      if (key === "g") {
        armedAt = e.timeStamp;
        return;
      }
      if (armedAt > 0 && e.timeStamp - armedAt < 1000) {
        const link = links.find((l) => l.key === key);
        if (link) {
          e.preventDefault();
          router.push(link.href);
        }
      }
      armedAt = 0;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [links, router]);
  return null;
}
