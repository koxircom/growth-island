"use client";

import { Leaf } from "lucide-react";
import { MinecraftGrassBlock } from "./minecraft-art";
import { useTheme } from "./theme-provider";

export function ThemeSwitcher({ compact = false }: { compact?: boolean }) {
  const { theme, copy, toggleTheme } = useTheme();
  const isMc = theme === "minecraft";
  return (
    <button
      type="button"
      className={`theme-switcher${isMc ? " is-minecraft" : ""}${compact ? " is-compact" : ""}`}
      aria-pressed={isMc}
      aria-label={`切换到${copy.switchToLabel}皮肤`}
      title={`当前：${isMc ? "我的世界方块皮肤" : "成长小岛原版"}，点击切换为${copy.switchToLabel}`}
      onClick={toggleTheme}
    >
      {isMc ? <Leaf size={17} aria-hidden="true" /> : <MinecraftGrassBlock size={17} />}
      <span className="theme-switcher-full">{copy.switchToLabel}</span>
      <span className="theme-switcher-short" aria-hidden="true">{copy.switchToShort}</span>
    </button>
  );
}
