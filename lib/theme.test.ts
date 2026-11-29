import { describe, expect, it } from "vitest";
import { normalizeThemeId, readStoredTheme, THEME_COPY, THEME_STORAGE_KEY, writeStoredTheme } from "./theme";

describe("theme configuration and persistence", () => {
  it("normalizes unknown theme values safely to island", () => {
    expect(normalizeThemeId("minecraft")).toBe("minecraft");
    expect(normalizeThemeId("island")).toBe("island");
    expect(normalizeThemeId("unknown")).toBe("island");
    expect(normalizeThemeId(null)).toBe("island");
  });

  it("provides full Simplified Chinese copy for both themes", () => {
    for (const id of ["island", "minecraft"] as const) {
      const c = THEME_COPY[id];
      expect(c.brandName.length).toBeGreaterThan(0);
      expect(c.starJarTitle.length).toBeGreaterThan(0);
      expect(c.badgeWallTitle.length).toBeGreaterThan(0);
      expect(c.earnedChartTitle(30)).toContain("30");
      expect(c.balanceChartTitle(14)).toContain("14");
      expect(Object.keys(c.altitudeNames).map(Number)).toEqual([20, 40, 60, 80, 100]);
    }
  });

  it("reads and writes stored theme safely in browser storage", () => {
    const store = new Map<string, string>();
    const g = globalThis as Record<string, unknown>;
    const prevLs = g.localStorage;
    g.localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    };
    try {
      expect(readStoredTheme()).toBe("island");
      writeStoredTheme("minecraft");
      expect(store.get(THEME_STORAGE_KEY)).toBe("minecraft");
      expect(readStoredTheme()).toBe("minecraft");
    } finally {
      if (prevLs === undefined) delete g.localStorage;
      else g.localStorage = prevLs;
    }
  });
});
