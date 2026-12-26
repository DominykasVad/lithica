import { type ReactNode, useEffect } from "react";
import { type Theme, useSetting } from "./settings";

export type { Theme };

function systemIsDark(): boolean {
  return (
    typeof matchMedia === "function" &&
    matchMedia("(prefers-color-scheme: dark)").matches
  );
}

/**
 * Puts the theme on the page: light, dark, Dracula, or as the system is.
 * The choice is a setting (src/app/settings.tsx); public/theme.js applies
 * this browser's copy before the page is drawn.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme] = useSetting("theme");

  useEffect(() => {
    // Dracula is a dark theme: drawn as dark, in its own colours
    const apply = () => {
      document.documentElement.classList.toggle(
        "dark",
        theme === "dark" ||
          theme === "dracula" ||
          (theme === "system" && systemIsDark()),
      );
      document.documentElement.classList.toggle("dracula", theme === "dracula");
    };
    apply();
    if (theme !== "system" || typeof matchMedia !== "function") {
      return;
    }
    const media = matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme]);

  return children;
}

export function useTheme(): { theme: Theme; setTheme(theme: Theme): void } {
  const [theme, setTheme] = useSetting("theme");
  return { theme, setTheme };
}
