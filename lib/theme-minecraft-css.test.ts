import { existsSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

describe("v1.1.1 Minecraft 2D theme architecture & guards", () => {
  it("scopes all CSS rules in app/theme-minecraft.css under html[data-theme=\"minecraft\"] without border-width", () => {
    const raw = readFileSync("app/theme-minecraft.css", "utf8");
    const css = stripComments(raw);
    expect(css).not.toMatch(/\bborder-width\s*:/i);

    let i = 0;
    while (i < css.length) {
      const open = css.indexOf("{", i);
      if (open === -1) break;
      const header = css.slice(i, open).trim();
      let depth = 1;
      let j = open + 1;
      while (j < css.length && depth > 0) {
        if (css[j] === "{") depth++;
        else if (css[j] === "}") depth--;
        j++;
      }
      i = j;
      if (!header) continue;
      if (header.startsWith("@font-face") || header.startsWith("@keyframes")) continue;
      for (const sel of header.split(",").map((s) => s.trim()).filter(Boolean)) {
        expect(sel.startsWith('html[data-theme="minecraft"]')).toBe(true);
      }
    }
  });

  it("keeps app/globals.css free of data-theme=minecraft rules", () => {
    const globals = readFileSync("app/globals.css", "utf8");
    expect(globals).not.toContain('[data-theme="minecraft"]');
  });

  it("ships subset pixel font under 460 KB and OFL license, and injects pre-paint script in app/layout.tsx", () => {
    const fontPath = "public/fonts/fusion-pixel-zh-subset.woff2";
    const oflPath = "public/fonts/fusion-pixel-OFL.txt";
    expect(existsSync(fontPath)).toBe(true);
    expect(existsSync(oflPath)).toBe(true);
    expect(statSync(fontPath).size).toBeGreaterThan(10_000);
    expect(statSync(fontPath).size).toBeLessThanOrEqual(460 * 1024);

    const layout = readFileSync("app/layout.tsx", "utf8");
    expect(layout).toContain("./theme-minecraft.css");
    expect(layout).toContain("growth-island-theme-v1");
    expect(layout).toContain("suppressHydrationWarning");
  });
});
