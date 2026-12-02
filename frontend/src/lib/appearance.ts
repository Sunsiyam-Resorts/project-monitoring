// Light / Dark / System appearance. public/theme.js owns the preference (it runs before the
// styles load); React reads it from <html> and changes it through window.portalAppearance.
import { useEffect, useState } from "react";

export type Theme = "light" | "dark";
/** The stored preference; public/theme.js ignores any other value. */
export type ThemePreference = Theme | "system";
export interface Appearance { theme: Theme; preference: ThemePreference }

declare global {
  interface Window {
    /** Set by public/theme.js before the app loads. */
    portalAppearance?: { get: () => ThemePreference; set: (preference: string) => void };
  }
}

const read = (): Appearance => ({
  theme: document.documentElement.dataset.theme === "dark" ? "dark" : "light",
  preference: (document.documentElement.dataset.themePreference || "system") as ThemePreference,
});

export function useAppearance() {
  const [value, setValue] = useState(read);
  useEffect(() => {
    const observer = new MutationObserver(() => setValue(read()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-theme-preference"] });
    return () => observer.disconnect();
  }, []);
  return value;
}

export const setAppearance = (preference: string) => window.portalAppearance?.set(preference);
export const toggleAppearance = () => setAppearance(read().theme === "dark" ? "light" : "dark");
