"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import {
  normalizeThemeId,
  readStoredTheme,
  THEME_CHANGE_EVENT,
  THEME_COPY,
  THEME_STORAGE_KEY,
  writeStoredTheme,
  type ThemeCopy,
  type ThemeId,
} from "../lib/theme";

type ThemeContextValue = {
  theme: ThemeId;
  copy: ThemeCopy;
  setTheme: (next: ThemeId) => void;
  toggleTheme: () => void;
};

const defaultContext: ThemeContextValue = {
  theme: "island",
  copy: THEME_COPY.island,
  setTheme: () => {},
  toggleTheme: () => {},
};

const ThemeContext = createContext<ThemeContextValue>(defaultContext);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeId>("island");

  useEffect(() => {
    const stored = readStoredTheme();
    setThemeState(stored);
    document.documentElement.dataset.theme = stored;

    const onStorage = (e: StorageEvent) => {
      if (e.key === THEME_STORAGE_KEY) {
        const next = normalizeThemeId(e.newValue);
        setThemeState(next);
        document.documentElement.dataset.theme = next;
      }
    };
    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent<ThemeId>).detail;
      const next = normalizeThemeId(detail);
      setThemeState(next);
      document.documentElement.dataset.theme = next;
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(THEME_CHANGE_EVENT, onCustom);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(THEME_CHANGE_EVENT, onCustom);
    };
  }, []);

  const setTheme = useCallback((next: ThemeId) => {
    const normalized = normalizeThemeId(next);
    setThemeState(normalized);
    if (typeof document !== "undefined") {
      document.documentElement.dataset.theme = normalized;
    }
    writeStoredTheme(normalized);
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(theme === "minecraft" ? "island" : "minecraft");
  }, [theme, setTheme]);

  return (
    <ThemeContext.Provider
      value={{
        theme,
        copy: THEME_COPY[theme],
        setTheme,
        toggleTheme,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
