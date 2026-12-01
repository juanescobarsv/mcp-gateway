/** Theme preference: "system" follows prefers-color-scheme; the others pin `data-theme` on <html>. */
export type ThemePref = "system" | "light" | "dark";
export const THEME_STORAGE_KEY = "mcpgw-theme";

export function parseThemePref(value: unknown): ThemePref {
  return value === "light" || value === "dark" ? value : "system";
}

/**
 * Inline <head> script: applies a stored preference before first paint, so a pinned theme never
 * flashes. Static string, no user data; storage failures (private mode) fall back to the system theme.
 */
export const THEME_INIT_SCRIPT = `try{var t=localStorage.getItem("${THEME_STORAGE_KEY}");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;

export function applyThemePref(
  pref: ThemePref,
  root: HTMLElement = document.documentElement,
): void {
  if (pref === "system") delete root.dataset.theme;
  else root.dataset.theme = pref;
  try {
    if (pref === "system") localStorage.removeItem(THEME_STORAGE_KEY);
    else localStorage.setItem(THEME_STORAGE_KEY, pref);
  } catch {
    // Storage blocked: the choice still applies for this page view.
  }
}
