"use client";

import { useEffect, type ReactNode } from "react";

export type Theme = "light";

export function ThemeProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    document.documentElement.dataset.theme = "light";
    document.documentElement.style.colorScheme = "light";
    try {
      localStorage.removeItem("elio_theme");
    } catch {
      // Storage is optional.
    }
  }, []);

  return <>{children}</>;
}

export function useTheme() {
  return {
    theme: "light" as const,
    setTheme: () => {},
  };
}
