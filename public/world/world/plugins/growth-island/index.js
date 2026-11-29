import { boot, FALLBACK_CATALOG, ISLAND_DEFAULTS } from "../../island-data.js";
import { TERRITORY_ZONES } from "../../layout.js";
import { fishArtDataUrl, rodArtDataUrl } from "./fish-art.js?v=1.8.0";
import { mobArtDataUrl } from "./mob-art.js?v=1.8.0";
import {
  activeVoiceKey,
  getVoiceSettings,
  matchRewardAudioUrl,
  playAudioUrl,
  playHabitVoice,
  playWorldPrompt,
  setVoiceEnabled,
  subscribeVoice,
} from "./voice.js?v=1.8.0";

function randomId() {
  const c = globalThis.crypto;
  if (typeof c?.randomUUID === "function") return c.randomUUID();
  if (typeof c?.getRandomValues !== "function") throw new Error("secure_random_unavailable");
  const b = c.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64;
  b[8] = (b[8] & 63) | 128;
  const h = Array.from(b, (n) => n.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = String(text);
  return node;
}

function normalizeStyle(raw) {
  return {
    v: 1,
    name: raw?.name || "",
    terrain: raw?.terrain || "meadow",
    house: raw?.house || "cabin",
    color: raw?.color || "blue",
    pet: raw?.pet || "cat",
    skin: raw?.skin || "classic",
    decor: Array.isArray(raw?.decor) ? [...raw.decor] : [],
  };
}

function defaultStyleForChildIndex(idx) {
  return {
    v: 1,
    name: "",
    terrain: "meadow",
    house: "cabin",
    color: idx === 1 ? "red" : "blue",
    pet: idx === 1 ? "dog" : "cat",
    skin: "classic",
    decor: [],
  };
}

function formatWeight(grams) {
  const g = Number(grams) || 0;
  return g >= 1000 ? `${(g / 1000).toFixed(2)} kg` : `${g} g`;
}

const RARITY_LABELS = {
  common: "普通",
  uncommon: "闪亮",
  rare: "稀有",
  epic: "史诗大鱼",
  legendary: "传说巨鱼",
};

const STYLES = `
.gi-top-badge {
  position: fixed;
  top: max(16px, env(safe-area-inset-top));
  left: max(16px, env(safe-area-inset-left));
  transform: none;
  z-index: 5;
  height: 44px;
  display: inline-flex;
  align-items: center;
  padding: 0 14px;
  background: var(--gui, #c4c2bc);
  color: var(--ink, #2b2b2b);
  border: 2px solid var(--line, #2a2926);
  box-shadow: inset 2px 2px 0 var(--gui-light, #e6e4de), inset -2px -2px 0 var(--gui-shade, #77746d);
  font-size: 14px;
  line-height: 1;
  font-weight: 700;
  pointer-events: none;
  max-width: min(36vw, 280px);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
body:has(.hc-controls) .gi-top-badge {
  left: 70px;
}
.gi-boundary-toast {
  position: fixed;
  top: 66px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 25;
  padding: 9px 16px;
  background: #fff3c4;
  color: #4a2d00;
  border: 2px solid #b8862a;
  box-shadow: 0 4px 12px rgba(0, 0, 0, .25);
  font-size: 13px;
  font-weight: 700;
  pointer-events: none;
  max-width: min(88vw, 380px);
  text-align: center;
}
.gi-auto-fish-toast {
  position: fixed;
  top: 66px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 24;
  padding: 9px 16px;
  background: #ecfdf5;
  color: #14532d;
  border: 2px solid #3c8527;
  box-shadow: 0 4px 12px rgba(0, 0, 0, .25);
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  max-width: min(90vw, 420px);
  text-align: center;
}
.gi-auto-fish-toggle {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 12px;
  border: 2px solid #3c8527;
  background: #eef8ea;
  cursor: pointer;
}
.gi-auto-fish-toggle input[type="checkbox"] {
  width: 18px;
  height: 18px;
  margin-top: 2px;
  accent-color: #3c8527;
  cursor: pointer;
  flex-shrink: 0;
}
.gi-auto-fish-toggle-copy {
  display: grid;
  gap: 3px;
}
.gi-box {
  display: grid;
  gap: 12px;
  color: #2b2b2b;
  background: #f4f2ec;
  padding: 14px 14px 20px;
  border: 2px solid #77746d;
}
.gi-panel-voice-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  flex-wrap: nowrap;
}
.gi-panel-voice-bar > small {
  min-width: 0;
  flex: 1;
}
.gi-nowrap {
  white-space: nowrap;
}
.gi-voice-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 8px;
  border: 2px solid #373737;
  background: #fff7dc;
  color: #1e1e1f;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
}
.gi-voice-btn.is-playing {
  background: #3c8527;
  color: #fff;
  border-color: #1d4d13;
}
.gi-territory-track {
  height: 14px;
  background: #2b2b2b;
  border: 2px solid #1e1e1e;
  overflow: hidden;
}
.gi-territory-fill {
  height: 100%;
  background: linear-gradient(90deg, #5fcf17, #3c8527);
}
.gi-zone-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  flex-wrap: wrap;
}
.gi-zone-actions .gi-pill {
  min-height: 40px;
  padding: 0 12px;
}
.gi-banner {
  background: #fff3c4;
  color: #2b2b2b;
  border: 2px solid #b8862a;
  padding: 12px 14px;
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}
.gi-banner strong { font-size: 17px; color: #1e1e1f; }
.gi-list { display: grid; gap: 10px; }
.gi-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border: 2px solid #555;
  background: #ebe9e4;
  color: #2b2b2b;
}
.gi-row.is-done { background: #d4f0c0; border-color: #3c8527; color: #1d4d13; }
.gi-row-meta { flex: 1 1 auto; display: grid; gap: 3px; min-width: 0; }
.gi-row-title-line { display: flex; align-items: center; gap: 6px; flex-wrap: nowrap; min-width: 0; }
.gi-row-title-line strong { min-width: 0; overflow-wrap: anywhere; }
.gi-row-meta strong { font-size: 15px; color: #1e1e1f; }
.gi-row-meta small { font-size: 12px; color: #4b4b4b; }
.gi-row > .mc-button { min-width: 76px; flex-shrink: 0; white-space: nowrap; }
.gi-row > .gi-pill { min-width: 76px; min-height: 36px; justify-content: center; flex-shrink: 0; }
.gi-pill {
  display: inline-flex;
  align-items: center;
  padding: 4px 10px;
  font-size: 12px;
  background: #6b6b6b;
  color: #fff;
  white-space: nowrap;
}
.gi-pill.is-good { background: #3c8527; }
.gi-pill.is-gold { background: #b8862a; }
.gi-btn-row { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 6px; }
.gi-badges-grid, .gi-cards-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
  gap: 10px;
}
.gi-fish-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(248px, 1fr));
  gap: 10px;
}
.gi-card-head-nowrap {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: nowrap;
  min-width: 0;
}
.gi-card-head-nowrap strong {
  font-size: 14px;
  color: #1e1e1f;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}
.gi-card-head-nowrap .gi-pill {
  padding: 3px 8px;
  font-size: 11px;
  flex-shrink: 0;
  white-space: nowrap;
}
.gi-fish-body {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.gi-fish-art {
  width: 48px;
  height: 48px;
  flex: 0 0 48px;
  border: 2px solid #8a867e;
  background: #e0f2fe;
  image-rendering: pixelated;
  object-fit: contain;
  opacity: 0.72;
  filter: grayscale(0.2);
}
.gi-fish-card.is-caught .gi-fish-art {
  border-color: #3c8527;
  opacity: 1;
  filter: none;
}
.gi-fish-meta {
  display: grid;
  gap: 3px;
  min-width: 0;
}
.gi-fish-lock {
  color: #9a3412;
  font-weight: 700;
}
.gi-rod-panel {
  border: 2px solid #b8862a;
  background: #fff9e6;
  padding: 12px;
  display: grid;
  gap: 10px;
}
.gi-rod-current {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.gi-rod-art {
  width: 48px;
  height: 48px;
  flex: 0 0 48px;
  border: 2px solid #b8862a;
  background: #f8fafc;
  image-rendering: pixelated;
}
.gi-rod-strip {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(126px, 1fr));
  gap: 6px;
}
.gi-rod-chip {
  border: 2px solid #9ca3af;
  background: #ebe9e4;
  padding: 6px 8px;
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.gi-rod-chip.is-equipped {
  border-color: #3c8527;
  background: #e7f6dc;
}
.gi-rod-chip.is-locked {
  opacity: 0.72;
}
.gi-rod-chip img {
  width: 28px;
  height: 28px;
  flex: 0 0 28px;
  image-rendering: pixelated;
}
.gi-rod-chip-copy {
  display: grid;
  gap: 1px;
  min-width: 0;
}
.gi-rod-chip-copy strong {
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: #1e1e1f;
}
.gi-rod-chip-copy small {
  font-size: 11px;
  color: #4b5563;
  white-space: nowrap;
}
.gi-spotlight-row {
  display: flex;
  align-items: center;
  gap: 10px;
}
.gi-spotlight-art {
  width: 48px;
  height: 48px;
  flex: 0 0 48px;
  border: 2px solid #b8862a;
  background: #e0f2fe;
  image-rendering: pixelated;
}
.gi-badge-item, .gi-mob-card, .gi-fish-card {
  border: 2px solid #555;
  padding: 10px;
  background: #e2dfd8;
  color: #2b2b2b;
  display: grid;
  gap: 6px;
  align-content: space-between;
}
.gi-badge-item.is-unlocked, .gi-mob-card.is-owned, .gi-fish-card.is-caught {
  border-color: #3c8527;
  background: #e7f6dc;
}
.gi-badge-item.is-custom {
  border-color: #b8862a;
  background: #fff9e6;
}
.gi-rank-tag {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  font-size: 11px;
  font-weight: 800;
  color: #fff;
  background: #0f766e;
  border: 2px solid #1e1e1e;
}
.gi-rank-tag.is-SS { background: #6d28d9; }
.gi-rank-tag.is-SSS { background: #d97706; }
.gi-mob-card.is-legendary {
  border-color: #7c3aed;
  background: #f3ecff;
}
.gi-mob-body {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.gi-mob-art {
  width: 48px;
  height: 48px;
  flex: 0 0 48px;
  border: 2px solid #8a867e;
  background: #f8fafc;
  image-rendering: pixelated;
  object-fit: contain;
}
.gi-mob-card.is-owned .gi-mob-art {
  border-color: #3c8527;
}
.gi-mob-card.is-legendary .gi-mob-art {
  border-color: #7c3aed;
}
.gi-mob-meta {
  display: grid;
  gap: 3px;
  min-width: 0;
}
.gi-badge-item strong, .gi-mob-card strong, .gi-fish-card strong { color: #1e1e1f; }
.gi-badge-item small, .gi-mob-card small, .gi-fish-card small { color: #4b4b4b; font-size: 12px; }
.gi-catch-spotlight {
  border: 2px solid #1d4ed8;
  background: #e8f1ff;
  padding: 12px 14px;
  display: grid;
  gap: 6px;
}
.gi-catch-spotlight.is-star {
  border-color: #b8862a;
  background: #fff7d6;
}
.gi-child-chip {
  padding: 8px 14px;
  border: 2px solid #373737;
  background: #d0d1d4;
  color: #1e1e1f;
  cursor: pointer;
  font-weight: 600;
}
.gi-child-chip.is-active { background: #3c8527; color: #fff; border-color: #1d4d13; }
.gi-studio-group {
  border: 2px solid #555;
  background: #ebe9e4;
  padding: 10px 12px;
  display: grid;
  gap: 8px;
}
.gi-studio-group label { font-size: 14px; font-weight: 700; color: #1e1e1f; }
.gi-studio-input {
  width: 100%;
  max-width: 280px;
  padding: 8px 10px;
  border: 2px solid #373737;
  background: #fff;
  color: #1e1e1f;
  font-size: 14px;
}
.gi-opt-grid { display: flex; flex-wrap: wrap; gap: 8px; }
.gi-opt-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 12px;
  border: 2px solid #373737;
  background: #d0d1d4;
  color: #1e1e1f;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.gi-opt-btn.is-active { background: #3c8527; color: #fff; border-color: #1d4d13; }
.gi-opt-btn:disabled { background: #c5c3bc; color: #5f5e59; border-color: #888; cursor: not-allowed; }
.gi-lock-tag {
  font-size: 11px;
  padding: 2px 6px;
  background: #6b6b6b;
  color: #fff;
}
.gi-error {
  border: 2px solid #a13c26;
  background: #fde8e4;
  color: #4a150b;
  padding: 12px;
  display: grid;
  gap: 10px;
}
.gi-mob-card .gi-btn-row {
  width: 100%;
}
.gi-mob-card .gi-btn-row .mc-button {
  flex: 1 1 auto;
  white-space: nowrap;
}
#corner button[data-plugin="growth-island"][data-plugin-control="star-balance"],
#corner button[data-plugin="growth-island"][data-plugin-control="voice-toggle"] {
  width: auto;
  height: 44px;
  min-height: 44px;
  padding: 0 12px;
  gap: 6px;
  display: inline-flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  overflow: visible;
}
#corner button[data-plugin="growth-island"][data-plugin-control="star-balance"] { min-width: 64px; }
#corner button[data-plugin="growth-island"][data-plugin-control="star-balance"] > span { display: none; }
#corner button[data-plugin="growth-island"][data-plugin-control="voice-toggle"] > span {
  width: 18px;
  height: 18px;
  flex: 0 0 18px;
}
.gi-corner-text {
  font-size: 14px;
  font-weight: 700;
  line-height: 1;
  color: #ffffff;
  text-shadow: 2px 2px 0 rgba(0, 0, 0, .35);
  white-space: nowrap;
}
@media (max-width: 720px), (max-height: 520px) {
  .gi-top-badge {
    top: max(12px, env(safe-area-inset-top));
    left: max(12px, env(safe-area-inset-left));
    transform: none;
    height: 40px;
    font-size: 13px;
    padding: 0 10px;
    max-width: calc(100vw - 266px);
  }
  #corner button[data-plugin="growth-island"][data-plugin-control="star-balance"],
  #corner button[data-plugin="growth-island"][data-plugin-control="voice-toggle"] {
    width: auto;
    height: 40px;
    min-height: 40px;
    padding: 0 9px;
  }
  #corner button[data-plugin="growth-island"][data-plugin-control="star-balance"] { min-width: 58px; }
  #corner button[data-plugin="growth-island"][data-plugin-control="voice-toggle"] > span {
    width: 16px;
    height: 16px;
    flex: 0 0 16px;
  }
}
@media (max-width: 600px) {
  .gi-row.gi-zone-row {
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
  }
  .gi-row.gi-zone-row .gi-zone-actions {
    width: 100%;
    justify-content: flex-end;
  }
}
`;

function makeSpeakerButton(label, key, onClick) {
  const playing = activeVoiceKey() === key;
  const btn = el("button", `gi-voice-btn${playing ? " is-playing" : ""}`, playing ? "🔊 停止" : `🔊 ${label}`);
  btn.type = "button";
  btn.setAttribute("aria-pressed", String(playing));
  btn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    onClick();
  });
  return btn;
}

const plugin = {
  setup(api) {
    api.ui.addStyle(STYLES);

    let childId = new URLSearchParams(location.search).get("child") || boot.summary?.child?.id || "";
    let summary = boot.summary || null;
    let authRequired = !!boot.authRequired;
    let loadError = boot.error || "";
    let disposed = false;
    let openStationId = null;
    let checkingHabitId = null;
    let draftStyle = normalizeStyle(summary?.island?.style || boot.style || ISLAND_DEFAULTS);
    let savingStyle = false;
    let studioSuccess = "";
    let studioError = "";
    let castingFishing = false;
    let togglingAutoFish = false;
    let lastCatch = null;
    let fishingError = "";
    let buyingCharId = null;
    let confirmCharId = null;
    let charMessage = "";
    let charError = "";
    let lastBoundaryToastAt = 0;
    let boundaryHideTimer = null;
    let autoFishHideTimer = null;
    let offlineBannerShownId = "";

    const badgeEl = el("div", "gi-top-badge", "方块成长世界");
    api.ui.mount(badgeEl);

    const boundaryToastEl = el("div", "gi-boundary-toast", "");
    boundaryToastEl.hidden = true;
    api.ui.mount(boundaryToastEl);

    const autoFishToastEl = el("button", "gi-auto-fish-toast", "");
    autoFishToastEl.type = "button";
    autoFishToastEl.hidden = true;
    autoFishToastEl.addEventListener("click", () => {
      autoFishToastEl.hidden = true;
      api.openPage?.("fishing");
    });
    api.ui.mount(autoFishToastEl);

    function showAutoFishToast(text, durationMs = 4800) {
      if (!text) return;
      autoFishToastEl.textContent = text;
      autoFishToastEl.hidden = false;
      clearTimeout(autoFishHideTimer);
      if (durationMs > 0) {
        autoFishHideTimer = setTimeout(() => {
          autoFishToastEl.hidden = true;
        }, durationMs);
      }
    }

    function hideAutoFishToast() {
      clearTimeout(autoFishHideTimer);
      autoFishToastEl.hidden = true;
    }

    if (boot.style?.terrain === "snow") {
      api.setWeatherMode?.("snow");
    }

    const homeUrl = () => (childId ? `/?view=child&child=${encodeURIComponent(childId)}` : "/");
    const rewardsUrl = () => (childId ? `/?view=rewards&child=${encodeURIComponent(childId)}` : "/?view=rewards");

    const starBtn = api.ui.addCornerButton({
      id: "star-balance",
      icon: "honors",
      label: { zh: "⭐ --", en: "⭐ --" },
      title: { zh: "前往星星宝箱", en: "Go to Star Chest" },
      onClick() {
        api.go("jar");
      },
    });
    const starBtnText = el("b", "gi-corner-text", "⭐ --");
    starBtn.el.append(starBtnText);

    const voiceCornerBtn = api.ui.addCornerButton({
      id: "voice-toggle",
      icon: getVoiceSettings().enabled ? "sound" : "mute",
      label: { zh: "童声开关", en: "Voice" },
      title: { zh: "开启或静音童声提示", en: "Toggle child voice" },
      onClick() {
        const next = setVoiceEnabled(!getVoiceSettings().enabled);
        syncVoiceButton();
        if (next.enabled) playWorldPrompt("station_tasks");
      },
    });
    const voiceBtnText = el("b", "gi-corner-text", "");
    voiceCornerBtn.el.append(voiceBtnText);

    function syncVoiceButton() {
      const on = getVoiceSettings().enabled;
      voiceCornerBtn.setIcon(on ? "sound" : "mute");
      voiceCornerBtn.setPressed(on);
      voiceBtnText.textContent = on ? "童声" : "静音";
    }
    syncVoiceButton();

    api.ui.addCornerButton({
      id: "back-island",
      icon: "portal",
      label: { zh: "回小岛", en: "Island" },
      title: { zh: "返回成长小岛", en: "Back to Growth Island" },
      onClick() {
        location.href = homeUrl();
      },
    });

    function showBoundaryBlockedToast() {
      const now = Date.now();
      if (now - lastBoundaryToastAt < 2500) return;
      lastBoundaryToastAt = now;
      const ter = computeTerritory();
      boundaryToastEl.textContent = ter.nextThreshold
        ? `前面领地尚未解锁，再攒 ${ter.gapToNext}★ 到手即可前往「${ter.nextName}」！`
        : "已到达海岛探险边界！";
      boundaryToastEl.hidden = false;
      playWorldPrompt("boundary_locked");
      clearTimeout(boundaryHideTimer);
      boundaryHideTimer = setTimeout(() => {
        boundaryToastEl.hidden = true;
      }, 3200);
    }

    function computeTerritory() {
      if (summary?.territory && Array.isArray(summary.territory.zones)) {
        return {
          ...summary.territory,
          zones: summary.territory.zones.map((z) => {
            const local = TERRITORY_ZONES.find((t) => t.id === z.id);
            return local ? { ...local, ...z } : z;
          }),
        };
      }
      const bal = Math.max(0, Math.floor(Number(summary?.balance ?? 0)));
      let current = TERRITORY_ZONES[0];
      let next = null;
      let totalArea = 0;
      const zones = TERRITORY_ZONES.map((z) => {
        const unlocked = bal >= z.need;
        if (unlocked) {
          current = z;
          totalArea += z.areaSqm;
        } else if (!next) {
          next = z;
        }
        return { ...z, unlocked, gap: unlocked ? 0 : Math.max(0, z.need - bal) };
      });
      return {
        level: current.level,
        maxLevel: 7,
        currentId: current.id,
        currentName: current.name,
        areaSqm: totalArea,
        currentBalance: bal,
        peakBalance: bal,
        nextThreshold: next ? next.need : null,
        nextName: next ? next.name : null,
        gapToNext: next ? Math.max(0, next.need - bal) : 0,
        unlockedIds: zones.filter((z) => z.unlocked).map((z) => z.id),
        zones,
      };
    }

    function updateBadge() {
      const name =
        summary?.island?.displayName ||
        (summary?.child?.nickname ? `${summary.child.nickname}的小岛` : "方块成长世界");
      badgeEl.textContent = name;
      document.title = `${name} · 成长小岛`;
    }

    function updateStarCorner() {
      if (authRequired) {
        starBtn.setLabel({ zh: "⭐ 未登录", en: "⭐ Sign in" });
        starBtnText.textContent = "⭐ 未登录";
        return;
      }
      if (!summary) {
        starBtn.setLabel({ zh: "⭐ --", en: "⭐ --" });
        starBtnText.textContent = "⭐ --";
        return;
      }
      const txt = `⭐ ${summary.balance}`;
      starBtn.setLabel({ zh: txt, en: txt });
      starBtnText.textContent = txt;
    }

    async function doCheckin(habit) {
      if (!summary || checkingHabitId) return;
      checkingHabitId = habit.id;
      renderOpenPanel();
      try {
        const res = await fetch("/api/rpc/family_mutate", {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            p_action: "checkin",
            p_payload: { habit_id: habit.id, day: summary.today },
            p_request_id: randomId(),
          }),
        });
        if (res.status === 401) {
          authRequired = true;
          summary = null;
        } else if (res.ok) {
          loadError = "";
          playWorldPrompt(habit.requiresApproval ? "checkin_pending" : "saved");
          await refreshSummary();
        } else {
          const payload = await res.json().catch(() => null);
          loadError = payload?.error || "打卡未能完成，请稍后重试。";
          playWorldPrompt("failure");
        }
      } catch {
        loadError = "网络暂时不稳定，请稍后重试。";
        playWorldPrompt("retry");
      } finally {
        checkingHabitId = null;
        renderOpenPanel();
      }
    }

    async function castFishing(practice, opts = {}) {
      const source = opts.source === "idle_auto" ? "idle_auto" : "manual";
      if (!summary || castingFishing) return null;
      castingFishing = true;
      fishingError = "";
      if (source === "manual") renderOpenPanel();
      await new Promise((r) => setTimeout(r, source === "idle_auto" ? 650 : 900));
      try {
        const res = await fetch("/api/world/fishing", {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            childId: summary.child.id,
            practice: Boolean(practice),
            source,
            requestId: randomId(),
          }),
        });
        if (res.status === 401) {
          authRequired = true;
          summary = null;
          return null;
        }
        const payload = await res.json().catch(() => null);
        if (!res.ok || !payload?.data) {
          if (payload?.error === "auto_fishing_disabled") {
            return null;
          }
          fishingError = "抛竿失败，请稍后重试。";
          if (source === "manual") playWorldPrompt("failure");
          return null;
        }
        lastCatch = payload.data.catch;
        summary = {
          ...summary,
          balance: payload.data.balance,
          territory: payload.data.territory,
          fishing: payload.data.fishing,
        };
        updateStarCorner();
        syncAngler();
        const gotStars = Number(lastCatch?.stars_awarded || 0) > 0;
        api.world?.angler?.triggerReel?.(gotStars);
        if (source === "manual") {
          playWorldPrompt(gotStars ? "fish_star_win" : "fish_common");
        } else if (lastCatch?.is_rewarded) {
          playWorldPrompt(gotStars ? "fish_star_win" : "fish_common");
        } else {
          api.sound?.play?.("splash", 0.3);
        }
        return lastCatch;
      } catch {
        fishingError = "网络暂时不稳定，请稍后重试。";
        if (source === "manual") playWorldPrompt("retry");
        return null;
      } finally {
        castingFishing = false;
        renderOpenPanel();
      }
    }

    async function toggleAutoFishing(nextEnabled) {
      if (!summary || togglingAutoFish) return;
      togglingAutoFish = true;
      fishingError = "";
      renderOpenPanel();
      try {
        const res = await fetch("/api/world/fishing", {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "set_auto",
            childId: summary.child.id,
            enabled: Boolean(nextEnabled),
          }),
        });
        if (res.status === 401) {
          authRequired = true;
          summary = null;
          return;
        }
        const payload = await res.json().catch(() => null);
        if (!res.ok || !payload?.data) {
          fishingError = "保存自动钓鱼设置失败，请稍后重试。";
          return;
        }
        summary = {
          ...summary,
          balance: payload.data.balance,
          territory: payload.data.territory,
          fishing: payload.data.fishing,
        };
        updateStarCorner();
        syncAngler();
        if (summary.fishing.autoFishingEnabled) {
          resetCloneCycle?.();
          showAutoFishToast("🎣 码头钓鱼分身已上岗！会自动替你垂钓并收集鱼类图鉴。", 3400);
        } else {
          showAutoFishToast("已暂停自动钓鱼分身，可随时再开启。", 2600);
        }
      } catch {
        fishingError = "网络暂时不稳定，请稍后重试。";
      } finally {
        togglingAutoFish = false;
        renderOpenPanel();
      }
    }

    async function buyCharacter(charItem) {
      if (!summary || buyingCharId) return;
      buyingCharId = charItem.id;
      confirmCharId = null;
      charError = "";
      charMessage = "";
      renderOpenPanel();
      try {
        const res = await fetch("/api/world/characters", {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "buy",
            childId: summary.child.id,
            characterId: charItem.id,
            requestId: randomId(),
          }),
        });
        const payload = await res.json().catch(() => null);
        if (res.status === 401) {
          charError = "登录已失效，请先返回成长小岛重新登录。";
          return;
        }
        if (!res.ok || !payload?.data) {
          const code = payload?.error;
          charError =
            code === "insufficient_stars"
              ? "在手星星还不够，先做习惯攒星或去钓鱼试试手气吧！"
              : code === "character_already_owned"
                ? "这位方块伙伴你已经拥有啦！"
                : code === "parent_required"
                  ? "当前为另一位孩子视角，不能兑换他人角色。"
                  : "兑换失败，请稍后重试。";
          playWorldPrompt(code === "insufficient_stars" ? "stars" : "failure");
          return;
        }
        summary = {
          ...summary,
          balance: payload.data.balance,
          territory: payload.data.territory,
          characters: payload.data.characters,
        };
        updateStarCorner();
        await api.world?.mobs?.sync(summary.characters.placedIds || []);
        charMessage = `已兑换「${charItem.name}」并放到你的小岛上咯！`;
        playWorldPrompt("mob_bought");
      } catch {
        charError = "网络暂时不稳定，请稍后重试。";
        playWorldPrompt("retry");
      } finally {
        buyingCharId = null;
        renderOpenPanel();
      }
    }

    async function toggleCharacter(charItem) {
      if (!summary || buyingCharId) return;
      buyingCharId = charItem.id;
      charError = "";
      charMessage = "";
      renderOpenPanel();
      try {
        const nextPlaced = !charItem.placed;
        const res = await fetch("/api/world/characters", {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "toggle",
            childId: summary.child.id,
            characterId: charItem.id,
            placed: nextPlaced,
          }),
        });
        const payload = await res.json().catch(() => null);
        if (!res.ok || !payload?.data) {
          charError = "调整失败，请稍后重试。";
          return;
        }
        summary = { ...summary, characters: payload.data.characters };
        await api.world?.mobs?.sync(summary.characters.placedIds || []);
        charMessage = nextPlaced ? `「${charItem.name}」已在小岛登场！` : `已暂时收起「${charItem.name}」。`;
      } catch {
        charError = "网络暂时不稳定，请稍后重试。";
      } finally {
        buyingCharId = null;
        renderOpenPanel();
      }
    }

    async function saveStudio() {
      if (!summary || savingStyle) return;
      savingStyle = true;
      studioError = "";
      studioSuccess = "";
      renderOpenPanel();
      try {
        const res = await fetch("/api/world/island", {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ childId: summary.child.id, style: draftStyle }),
        });
        if (res.status === 401) {
          studioError = "登录已失效，请先返回成长小岛重新登录。";
          return;
        }
        const payload = await res.json().catch(() => null);
        if (!res.ok) {
          const code = payload?.error;
          studioError =
            code === "island_item_locked"
              ? "有选中的装扮尚未达到解锁条件，请取消后重试。"
              : code === "invalid_island_style"
                ? "小岛名称不能超过 12 字且不能包含特殊符号。"
                : code === "parent_required"
                  ? "当前处于另一位孩子视角，不能修改他人小岛。"
                  : "保存小岛装扮失败，请稍后重试。";
          playWorldPrompt("failure");
          return;
        }
        studioSuccess = "保存成功，正在为你重建小岛…";
        playWorldPrompt("studio_saved");
        renderOpenPanel();
        setTimeout(() => location.reload(), 1200);
      } catch {
        studioError = "网络暂时不稳定，装扮尚未保存，请稍后重试。";
        playWorldPrompt("retry");
      } finally {
        savingStyle = false;
        renderOpenPanel();
      }
    }

    function renderErrorBlock(msg, needLogin) {
      const box = el("div", "gi-error");
      box.append(el("p", "", msg));
      const row = el("div", "gi-btn-row");
      if (needLogin) {
        const btn = el("button", "mc-button", "返回成长小岛登录");
        btn.type = "button";
        btn.addEventListener("click", () => {
          location.href = "/";
        });
        row.append(btn);
      } else {
        const btn = el("button", "mc-button", "重新读取");
        btn.type = "button";
        btn.addEventListener("click", () => void refreshSummary());
        row.append(btn);
      }
      box.append(row);
      return box;
    }

    function renderVoiceHeader(box, stationId, subtitleText) {
      const bar = el("div", "gi-panel-voice-bar");
      bar.append(el("small", "", subtitleText));
      const voiceKey = `station_${stationId}`;
      bar.append(
        makeSpeakerButton("语音介绍", voiceKey, () => {
          playWorldPrompt(voiceKey, { toggle: true });
        }),
      );
      box.append(bar);
    }

    function renderStudio(box) {
      const island = summary.island || { style: draftStyle, displayName: `${summary.child.nickname}的小岛`, lifetime: 0, catalog: FALLBACK_CATALOG };
      const catalog = island.catalog || FALLBACK_CATALOG;
      const childIdx = Math.max(0, (summary.children || []).findIndex((c) => c.id === summary.child.id));

      const banner = el("div", "gi-banner");
      banner.append(
        el("strong", "", `${summary.child.nickname}的装扮工坊`),
        el("span", "gi-pill is-good", `已累计获得 ${island.lifetime}★（只解锁不扣星）`),
      );
      box.append(banner);

      const nameGroup = el("div", "gi-studio-group");
      nameGroup.append(el("label", "", "小岛名称（最多 12 字，留空默认以孩子名字命名）"));
      const input = document.createElement("input");
      input.type = "text";
      input.maxLength = 12;
      input.className = "gi-studio-input";
      input.placeholder = `${summary.child.nickname}的小岛`;
      input.value = draftStyle.name;
      input.addEventListener("input", () => {
        draftStyle.name = input.value;
      });
      nameGroup.append(input);
      box.append(nameGroup);

      const groups = [
        ["terrain", "地形风景", false],
        ["house", "小岛小屋", false],
        ["color", "主题配色", false],
        ["pet", "陪伴宠物", false],
        ["skin", "角色皮肤", false],
        ["decor", "额外装饰（可多选）", true],
      ];
      for (const [key, label, multi] of groups) {
        const grp = el("div", "gi-studio-group");
        grp.append(el("label", "", label));
        const grid = el("div", "gi-opt-grid");
        for (const opt of catalog[key] || []) {
          const active = multi ? draftStyle.decor.includes(opt.id) : draftStyle[key] === opt.id;
          const btn = el("button", `gi-opt-btn${active ? " is-active" : ""}`);
          btn.type = "button";
          btn.disabled = !opt.unlocked || savingStyle;
          btn.append(el("span", "", opt.label));
          if (!opt.unlocked) btn.append(el("span", "gi-lock-tag", `累计 ${opt.need}★ 解锁`));
          btn.addEventListener("click", () => {
            if (!opt.unlocked || savingStyle) return;
            if (multi) {
              draftStyle.decor = draftStyle.decor.includes(opt.id)
                ? draftStyle.decor.filter((d) => d !== opt.id)
                : [...draftStyle.decor, opt.id];
            } else {
              draftStyle[key] = opt.id;
            }
            studioError = "";
            studioSuccess = "";
            renderOpenPanel();
          });
          grid.append(btn);
        }
        grp.append(grid);
        box.append(grp);
      }

      if (studioError) box.append(el("div", "gi-error", studioError));
      if (studioSuccess) box.append(el("span", "gi-pill is-good", studioSuccess));

      const btnRow = el("div", "gi-btn-row");
      const saveBtn = el("button", "mc-button", savingStyle ? "正在保存…" : "保存并重建小岛");
      saveBtn.type = "button";
      saveBtn.disabled = savingStyle;
      saveBtn.addEventListener("click", () => void saveStudio());

      const resetBtn = el("button", "gi-child-chip", "恢复默认");
      resetBtn.type = "button";
      resetBtn.disabled = savingStyle;
      resetBtn.addEventListener("click", () => {
        draftStyle = defaultStyleForChildIndex(childIdx);
        studioError = "";
        studioSuccess = "已恢复默认搭配，点击“保存并重建小岛”即可生效。";
        renderOpenPanel();
      });
      btnRow.append(saveBtn, resetBtn);
      box.append(btnRow);
    }

    function renderFishing(box) {
      const fish = summary.fishing;
      if (!fish) {
        box.append(el("p", "", "星海钓鱼数据正在初始化，请稍候刷新。"));
        return;
      }
      const odds = fish.odds;
      const banner = el("div", "gi-banner");
      banner.append(
        el("strong", "", `星海钓鱼台 · 在手 ${summary.balance} ★`),
        el(
          "span",
          `gi-pill${fish.canRewardToday ? " is-good" : ""}`,
          fish.canRewardToday ? "今日幸运钓星：可用" : "今日有奖已钓 · 可继续练习集图鉴",
        ),
      );
      box.append(banner);

      const toggleWrap = el("label", "gi-auto-fish-toggle");
      const toggleInput = document.createElement("input");
      toggleInput.type = "checkbox";
      toggleInput.checked = fish.autoFishingEnabled !== false;
      toggleInput.disabled = togglingAutoFish;
      toggleInput.setAttribute("aria-label", "空闲时自动去钓鱼");
      toggleInput.addEventListener("change", () => {
        void toggleAutoFishing(toggleInput.checked);
      });
      const toggleCopy = el("div", "gi-auto-fish-toggle-copy");
      toggleCopy.append(
        el("strong", "", `空闲时让钓鱼分身自动钓鱼${togglingAutoFish ? "（保存中…）" : ""}`),
        el(
          "small",
          "",
          "默认开启：海边「钓鱼分身」会自动替你甩竿垂钓，不打扰主角自由探险；有奖杆用完后继续自动练杆攒图鉴；整天没上线则次日自动补钓。",
        ),
      );
      toggleWrap.append(toggleInput, toggleCopy);
      box.append(toggleWrap);

      if (fish.currentRod) {
        const rodPanel = el("div", "gi-rod-panel");
        const rodCur = el("div", "gi-rod-current");
        const rodImg = document.createElement("img");
        rodImg.className = "gi-rod-art";
        rodImg.src = rodArtDataUrl(fish.currentRod.id);
        rodImg.alt = fish.currentRod.name;
        const rodCopy = el("div", "gi-fish-meta");
        rodCopy.append(
          el("strong", "", `当前自动装备：${fish.currentRod.name}（Lv.${fish.currentRod.tier}）`),
          el("small", "", fish.currentRod.desc),
          el(
            "small",
            "",
            fish.nextRod
              ? `再攒 ${Math.max(0, fish.nextRod.minBalance - summary.balance)}★ 达标「${fish.nextRod.minBalance}★」将自动升级「${fish.nextRod.name}」`
              : "已自动装备最高阶「龙息星海神竿」全鱼种爆率加成！",
          ),
        );
        rodCur.append(rodImg, rodCopy);
        rodPanel.append(rodCur);

        if (Array.isArray(fish.rods)) {
          const strip = el("div", "gi-rod-strip");
          for (const rod of fish.rods) {
            const chip = el(
              "div",
              `gi-rod-chip${rod.equipped ? " is-equipped" : rod.unlocked ? "" : " is-locked"}`,
            );
            const rImg = document.createElement("img");
            rImg.src = rodArtDataUrl(rod.id);
            rImg.alt = rod.name;
            const rCopy = el("div", "gi-rod-chip-copy");
            rCopy.append(
              el("strong", "", rod.name),
              el("small", "", rod.equipped ? "已装备" : rod.unlocked ? "已解锁" : `${rod.minBalance}★解锁`),
            );
            chip.append(rImg, rCopy);
            strip.append(chip);
          }
          rodPanel.append(strip);
        }
        box.append(rodPanel);
      }

      if (fish.recentOfflineCatch) {
        const oc = fish.recentOfflineCatch;
        const offBox = el("div", `gi-catch-spotlight${oc.stars_awarded > 0 ? " is-star" : ""}`);
        const offRow = el("div", "gi-spotlight-row");
        const offImg = document.createElement("img");
        offImg.className = "gi-spotlight-art";
        offImg.src = fishArtDataUrl(oc.fish_id);
        offImg.alt = oc.fish_name;
        const offMeta = el("div", "gi-fish-meta");
        offMeta.append(
          el(
            "strong",
            "",
            `离线自动代钓（${String(oc.day).slice(0, 10)}）：${oc.fish_name}（${oc.size_cm} cm / ${formatWeight(oc.weight_g)}）`,
          ),
          el(
            "span",
            "",
            oc.stars_awarded > 0 ? `已替你入账 +${oc.stars_awarded} ★，不漏一分利息收益！` : "已自动收录鱼类图鉴。",
          ),
        );
        offRow.append(offImg, offMeta);
        offBox.append(offRow);
        box.append(offBox);
      }

      const probBox = el("div", "gi-studio-group");
      probBox.append(
        el(
          "strong",
          "",
          `当前垂钓加成：中星概率 ${odds.starChancePct}% · 大鱼概率 ${odds.bigFishChancePct}% · 体型加成 +${odds.sizeBoostPct}%`,
        ),
        el(
          "small",
          "",
          `存的在手星星越多，钓上稀有大鱼和更多星星的概率就越大（当前钓竿最高 +${odds.maxPossibleStars}★，升级高阶神竿最高可一竿 +5★ 神话龙鱼）！${
            odds.nextBoostAt ? `在手存到 ${odds.nextBoostAt}★ 还能再提升一档概率。` : "已达最高运气加成档位！"
          }`,
        ),
      );
      box.append(probBox);

      if (fishingError) box.append(el("div", "gi-error", fishingError));

      const castRow = el("div", "gi-btn-row");
      const castBtn = el(
        "button",
        "mc-button",
        castingFishing
          ? "正在收线拉鱼…"
          : fish.canRewardToday
            ? "抛竿钓星星鱼！（今日幸运一竿）"
            : "再甩一竿！（收集图鉴大鱼）",
      );
      castBtn.type = "button";
      castBtn.disabled = castingFishing;
      castBtn.addEventListener("click", () => void castFishing(!fish.canRewardToday));
      castRow.append(castBtn);
      box.append(castRow);

      if (lastCatch) {
        const card = el("div", `gi-catch-spotlight${lastCatch.stars_awarded > 0 ? " is-star" : ""}`);
        const row = el("div", "gi-spotlight-row");
        const img = document.createElement("img");
        img.className = "gi-spotlight-art";
        img.src = fishArtDataUrl(lastCatch.fish_id);
        img.alt = lastCatch.fish_name;
        const meta = el("div", "gi-fish-meta");
        const catchTitle = el("strong", "", `刚刚钓上：${lastCatch.fish_name}`);
        catchTitle.append(
          el("span", "gi-nowrap", `（${RARITY_LABELS[lastCatch.rarity] || lastCatch.rarity}）`),
        );
        meta.append(
          catchTitle,
          el(
            "span",
            "",
            `体长 ${lastCatch.size_cm} cm · 重量 ${formatWeight(lastCatch.weight_g)} · ${
              lastCatch.stars_awarded > 0 ? `获得 +${lastCatch.stars_awarded} ★！` : "已收录鱼类图鉴"
            }`,
          ),
        );
        row.append(img, meta);
        card.append(row);
        box.append(card);
      }

      if (fish.biggestCatch) {
        box.append(
          el(
            "small",
            "",
            `历史巨鱼纪录：${fish.biggestCatch.fish_name} ${fish.biggestCatch.size_cm} cm（${formatWeight(
              fish.biggestCatch.weight_g,
            )}）· 钓鱼已获 ${fish.totalStarEarned} ★`,
          ),
        );
      }

      box.append(el("strong", "", `海岛鱼类图鉴（已收集 ${fish.caughtSpeciesCount} / ${fish.totalSpeciesCount} 种）`));
      const grid = el("div", "gi-fish-grid");
      for (const sp of fish.speciesProgress) {
        const card = el("div", `gi-fish-card${sp.caughtCount > 0 ? " is-caught" : ""}`);
        const head = el("div", "gi-card-head-nowrap");
        head.append(
          el("strong", "", sp.name),
          el("span", `gi-pill${sp.stars > 0 ? " is-gold" : ""}`, sp.stars > 0 ? `+${sp.stars}★ ${sp.rarityLabel}` : sp.rarityLabel),
        );
        card.append(head);

        const bodyRow = el("div", "gi-fish-body");
        const fishImg = document.createElement("img");
        fishImg.className = "gi-fish-art";
        fishImg.src = fishArtDataUrl(sp.id);
        fishImg.alt = sp.name;
        const metaCol = el("div", "gi-fish-meta");
        metaCol.append(
          el(
            "small",
            "",
            sp.caughtCount > 0
              ? `已钓 ${sp.caughtCount} 次 · 纪录 ${sp.bestCm} cm / ${formatWeight(sp.bestGrams)}`
              : `待解锁 · 体型约 ${sp.minCm}~${sp.maxCm} cm`,
          ),
          el(
            "small",
            sp.rodUnlocked ? "" : "gi-fish-lock",
            sp.rodUnlocked
              ? `${sp.requiredRodName || "竹木新手竿"}已解锁`
              : `需 ${sp.requiredRodName}（${sp.requiredBalance}★）解锁`,
          ),
        );
        bodyRow.append(fishImg, metaCol);
        card.append(bodyRow);
        grid.append(card);
      }
      box.append(grid);
    }

    function renderMobs(box) {
      const chars = summary.characters;
      if (!chars) {
        box.append(el("p", "", "方块角色商店正在准备中，请稍候刷新。"));
        return;
      }
      const banner = el("div", "gi-banner");
      banner.append(
        el("strong", "", `方块角色商店 · 可用 ${summary.balance} ★`),
        el("span", "gi-pill is-good", `已拥有 ${chars.ownedCount} / ${chars.totalCount} 位 · 最高仅 10★`),
      );
      box.append(banner);
      box.append(el("small", "", "兑换的角色会立刻出现在你的 3D 小岛上陪伴散步或飞翔（所有角色不超过 10 颗星）。"));

      if (charError) box.append(el("div", "gi-error", charError));
      if (charMessage) box.append(el("span", "gi-pill is-good", charMessage));

      const grid = el("div", "gi-cards-grid");
      for (const item of chars.items) {
        const card = el(
          "div",
          `gi-mob-card${item.owned ? " is-owned" : ""}${item.tier === "传说" ? " is-legendary" : ""}`,
        );
        const top = el("div", "gi-card-head-nowrap");
        top.append(
          el("strong", "", item.name),
          el("span", `gi-pill${item.tier === "传说" ? " is-gold" : ""}`, `${item.tier} · ${item.cost}★`),
        );
        card.append(top);
        const mobBody = el("div", "gi-mob-body");
        const mobImg = document.createElement("img");
        mobImg.className = "gi-mob-art";
        mobImg.src = mobArtDataUrl(item.id);
        mobImg.alt = item.name;
        const mobMeta = el("div", "gi-mob-meta");
        mobMeta.append(el("small", "", item.zoneHint), el("small", "", item.desc));
        mobBody.append(mobImg, mobMeta);
        card.append(mobBody);

        const act = el("div", "gi-btn-row");
        if (item.owned) {
          const btn = el("button", "mc-button", buyingCharId === item.id ? "更新中…" : item.placed ? "已在岛上（点击收起）" : "放到岛上");
          btn.type = "button";
          btn.disabled = buyingCharId !== null;
          btn.addEventListener("click", () => void toggleCharacter(item));
          act.append(btn);
        } else if (confirmCharId === item.id) {
          const okBtn = el("button", "mc-button", `确认花 ${item.cost}★ 兑换`);
          okBtn.type = "button";
          okBtn.disabled = buyingCharId !== null;
          okBtn.addEventListener("click", () => void buyCharacter(item));
          const cancelBtn = el("button", "gi-child-chip", "取消");
          cancelBtn.type = "button";
          cancelBtn.addEventListener("click", () => {
            confirmCharId = null;
            renderOpenPanel();
          });
          act.append(okBtn, cancelBtn);
        } else {
          const btn = el(
            "button",
            "mc-button",
            buyingCharId === item.id ? "兑换中…" : item.affordable ? `用 ${item.cost}★ 兑换` : `还差 ${item.gap}★`,
          );
          btn.type = "button";
          btn.disabled = !item.affordable || buyingCharId !== null;
          btn.addEventListener("click", () => {
            confirmCharId = item.id;
            charError = "";
            charMessage = "";
            renderOpenPanel();
          });
          act.append(btn);
        }
        card.append(act);
        grid.append(card);
      }
      box.append(grid);
    }

    function renderStation(stationId, container) {
      if (!container) return;
      if (authRequired) {
        container.replaceChildren(renderErrorBlock("当前尚未登录家庭账号，请先回到成长小岛登录后再查看方块世界数据。", true));
        return;
      }
      if (loadError && !summary) {
        container.replaceChildren(renderErrorBlock(loadError, false));
        return;
      }
      if (!summary) {
        container.replaceChildren(el("p", "", "正在同步成长小岛实时数据…"));
        return;
      }

      const box = el("div", "gi-box");
      if (loadError) box.append(el("p", "gi-pill", loadError));
      renderVoiceHeader(box, stationId, `${summary.child.nickname} · 点右侧听本区说明`);

      if (stationId === "tasks") {
        const banner = el("div", "gi-banner");
        const title = summary.dailyGoal.rest
          ? `${summary.child.nickname} · 今天是休息日`
          : `${summary.child.nickname} · 今日完成 ${summary.dailyGoal.done}/${summary.dailyGoal.total} (${summary.dailyGoal.rate}%)`;
        banner.append(el("strong", "", title), el("span", "gi-pill is-good", `⭐ ${summary.balance} 星`));
        box.append(banner);

        if (!summary.tasks.length) {
          box.append(el("p", "", "今天还没有安排任务。"));
        } else {
          const list = el("div", "gi-list");
          for (const task of summary.tasks) {
            const row = el("div", `gi-row${task.completed ? " is-done" : ""}`);
            const meta = el("div", "gi-row-meta");
            const titleLine = el("div", "gi-row-title-line");
            titleLine.append(
              el("strong", "", task.name),
              makeSpeakerButton("读任务", `habit:${task.id}`, () => void playHabitVoice(task, summary.child.id)),
            );
            meta.append(
              titleLine,
              el(
                "small",
                "",
                `+${task.stars} ★ · 今日 ${task.doneCount}/${task.targetCount}${task.requiresApproval ? " · 需家长确认" : ""}`,
              ),
            );
            row.append(meta);
            if (task.completed) {
              row.append(el("span", "gi-pill is-good", "已完成"));
            } else if (summary.dailyGoal.rest) {
              row.append(el("span", "gi-pill", "休息日"));
            } else {
              const label = checkingHabitId === task.id
                ? "记录中…"
                : task.doneCount > 0 && task.targetCount > 1
                  ? `打卡 ${task.doneCount}/${task.targetCount}`
                  : "完成";
              const btn = el("button", "mc-button", label);
              btn.type = "button";
              btn.disabled = checkingHabitId !== null;
              btn.addEventListener("click", () => void doCheckin(task));
              row.append(btn);
            }
            list.append(row);
          }
          box.append(list);
        }
      } else if (stationId === "jar") {
        const bal = Math.max(0, Math.floor(summary.balance));
        const banner = el("div", "gi-banner");
        banner.append(
          el("strong", "", `${summary.child.nickname}的星星宝箱：${bal} ★`),
          el("span", "gi-pill is-good", `${Math.floor(bal / 10)} 颗十星宝石 + ${bal % 10} 颗小星`),
        );
        box.append(banner);
        const ter = computeTerritory();
        box.append(
          el(
            "p",
            "",
            ter.nextThreshold
              ? `已扩张 ${ter.level}/${ter.maxLevel} 片领地（设施面积 ${ter.areaSqm}㎡ · ${ter.currentName}），在手再攒 ${ter.gapToNext}★ 永久解锁「${ter.nextName}」！`
              : `已完整扩张全部 ${ter.maxLevel} 大核心领地（设施面积 ${ter.areaSqm}㎡）！`,
          ),
        );
        const row = el("div", "gi-btn-row");
        const goBtn = el("button", "mc-button", "回小岛查看星星明细");
        goBtn.type = "button";
        goBtn.addEventListener("click", () => {
          location.href = homeUrl();
        });
        row.append(goBtn);
        box.append(row);
      } else if (stationId === "rewards") {
        const banner = el("div", "gi-banner");
        banner.append(
          el("strong", "", `可用余额：${summary.balance} ★`),
          el("span", "gi-pill", `共 ${summary.rewards.length} 项心愿奖励`),
        );
        box.append(banner);
        if (!summary.rewards.length) {
          box.append(el("p", "", "当前还没有可兑换的心愿奖励。"));
        } else {
          const list = el("div", "gi-list");
          for (const rew of summary.rewards.slice(0, 12)) {
            const row = el("div", `gi-row${rew.affordable ? " is-done" : ""}`);
            const meta = el("div", "gi-row-meta");
            const titleLine = el("div", "gi-row-title-line");
            titleLine.append(el("strong", "", rew.name));
            const audioUrl = matchRewardAudioUrl(rew.name);
            if (audioUrl) {
              titleLine.append(
                makeSpeakerButton("读心愿", `reward:${rew.id}`, () => playAudioUrl(audioUrl, `reward:${rew.id}`, { toggle: true })),
              );
            }
            meta.append(
              titleLine,
              el("small", "", `${rew.cost} ★ · ${rew.kind === "device_time" ? "计时奖励" : "活动奖励"}`),
            );
            row.append(
              meta,
              el("span", `gi-pill${rew.affordable ? " is-good" : ""}`, rew.affordable ? "可兑换" : `差 ${rew.gap} ★`),
            );
            list.append(row);
          }
          box.append(list);
        }
        const row = el("div", "gi-btn-row");
        const goBtn = el("button", "mc-button", "前往村庄交易所兑换");
        goBtn.type = "button";
        goBtn.addEventListener("click", () => {
          location.href = rewardsUrl();
        });
        row.append(goBtn);
        box.append(row);
      } else if (stationId === "tower") {
        const ter = computeTerritory();
        const banner = el("div", "gi-banner");
        banner.append(
          el("strong", "", `Lv.${ter.level} / ${ter.maxLevel} · ${ter.currentName}`),
          el("span", "gi-pill is-good", `设施总面积 ${ter.areaSqm}㎡ · 最高在手 ${ter.peakBalance}★`),
        );
        box.append(banner);

        const track = el("div", "gi-territory-track");
        const fill = el("div", "gi-territory-fill");
        fill.style.width = `${Math.min(100, Math.round((ter.level / ter.maxLevel) * 100))}%`;
        track.append(fill);
        box.append(track);

        box.append(
          el(
            "p",
            "",
            ter.nextThreshold
              ? `当前在手 ${summary.balance}★，再多攒 ${ter.gapToNext}★ 达标「${ter.nextThreshold}★」即可永久解锁「${ter.nextName}」（达标一次就永久保留，花掉星星不收回）。`
              : `恭喜！${summary.child.nickname}已永久解锁全部 ${ter.maxLevel} 大主题领地与末影龙圣殿！`,
          ),
        );

        const list = el("div", "gi-list");
        for (const z of ter.zones) {
          const row = el("div", `gi-row gi-zone-row${z.unlocked ? " is-done" : ""}`);
          const meta = el("div", "gi-row-meta");
          const zTitle = el("strong", "", `Lv.${z.level} · ${z.name}`);
          zTitle.append(el("span", "gi-nowrap", `（${z.areaSqm}㎡）`));
          meta.append(
            zTitle,
            el("small", "", `在手达 ${z.need}★ 永久解锁 · ${z.desc}`),
          );
          const actions = el("div", "gi-zone-actions");
          actions.append(el("span", `gi-pill${z.unlocked ? " is-good" : ""}`, z.unlocked ? "已永久解锁" : `差 ${z.gap}★`));
          if (z.unlocked && Array.isArray(z.teleport)) {
            const tpBtn = el("button", "mc-button", "传送去看看");
            tpBtn.type = "button";
            tpBtn.addEventListener("click", () => {
              playWorldPrompt("teleport_go");
              api.teleport?.(z.teleport[0], z.teleport[1], z.showcase || null);
            });
            actions.append(tpBtn);
          }
          row.append(meta, actions);
          list.append(row);
        }
        box.append(list);
      } else if (stationId === "fishing") {
        renderFishing(box);
      } else if (stationId === "mobs") {
        renderMobs(box);
      } else if (stationId === "badges") {
        if (!summary.badges.visible) {
          box.append(el("p", "", "当前账号查看权限已隐藏成就流水明细。"));
        } else {
          const banner = el("div", "gi-banner");
          const customCount = (summary.badges.customItems || []).length;
          banner.append(
            el("strong", "", `${summary.child.nickname}的成就徽章墙`),
            el(
              "span",
              "gi-pill is-good",
              customCount > 0
                ? `专属 ${customCount} · 成就 ${summary.badges.unlockedCount} / ${summary.badges.totalCount}`
                : `已解锁 ${summary.badges.unlockedCount} / ${summary.badges.totalCount}`,
            ),
          );
          box.append(banner);
          if (customCount > 0) {
            const customTitle = el("div", "gi-banner");
            customTitle.append(el("strong", "", "专属成长徽章（家长特别颁发）"));
            box.append(customTitle);
            const customGrid = el("div", "gi-badges-grid");
            for (const cb of summary.badges.customItems) {
              const card = el("div", "gi-badge-item is-unlocked is-custom");
              const head = el("div", "gi-card-head-nowrap");
              head.append(
                el("span", `gi-rank-tag is-${cb.rank}`, `${cb.rank} 级`),
                el("span", "gi-pill is-gold", `+${cb.stars} ★`),
              );
              card.append(
                head,
                el("strong", "", cb.title),
                el("small", "", cb.note || "家长特别颁发的专属成长纪念"),
              );
              customGrid.append(card);
            }
            box.append(customGrid);
          }
          const grid = el("div", "gi-badges-grid");
          for (const b of summary.badges.items) {
            const card = el("div", `gi-badge-item${b.unlocked ? " is-unlocked" : ""}`);
            card.append(
              el("strong", "", b.title),
              el("small", "", b.desc),
              el("span", `gi-pill${b.unlocked ? " is-good" : ""}`, b.progressText),
            );
            grid.append(card);
          }
          box.append(grid);
        }
      } else if (stationId === "garden") {
        const banner = el("div", "gi-banner");
        banner.append(
          el("strong", "", `${summary.familyName} · 拜访小岛成员`),
          el("span", "gi-pill is-good", `当前：${summary.child.nickname}`),
        );
        box.append(banner);
        const btnRow = el("div", "gi-btn-row");
        for (const ch of summary.children) {
          const chip = el("button", `gi-child-chip${ch.id === summary.child.id ? " is-active" : ""}`, ch.nickname);
          chip.type = "button";
          chip.addEventListener("click", () => {
            if (ch.id === summary.child.id) return;
            const url = new URL(location.href);
            url.searchParams.set("child", ch.id);
            location.href = url.href;
          });
          btnRow.append(chip);
        }
        box.append(btnRow);
        box.append(
          el(
            "p",
            "",
            summary.dailyGoal.rest
              ? "今天是休息日，花园正在安静休养。"
              : `今日共需完成 ${summary.dailyGoal.total} 次习惯，已完成 ${summary.dailyGoal.done} 次。切换孩子后会重建并加载对方的小岛场景。`,
          ),
        );
      } else if (stationId === "studio") {
        renderStudio(box);
      } else if (stationId === "home") {
        box.append(el("p", "", `这扇木门通回「${summary.familyName}」的二维日常页面。`));
        const btnRow = el("div", "gi-btn-row");
        const b1 = el("button", "mc-button", `返回 ${summary.child.nickname} 的主页`);
        b1.type = "button";
        b1.addEventListener("click", () => {
          location.href = homeUrl();
        });
        const b2 = el("button", "mc-button", "直达兑换工坊");
        b2.type = "button";
        b2.addEventListener("click", () => {
          location.href = rewardsUrl();
        });
        btnRow.append(b1, b2);
        box.append(btnRow);
      }

      container.replaceChildren(box);
    }

    function renderOpenPanel() {
      const panel = document.getElementById("panel");
      if (!panel || !panel.open || !openStationId) return;
      const target = panel.querySelector(`#gi-station-${openStationId}`);
      renderStation(openStationId, target);
    }

    async function refreshSummary() {
      if (disposed) return;
      try {
        const res = await fetch("/api/world/summary", {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ childId }),
        });
        if (disposed) return;
        if (res.status === 401) {
          authRequired = true;
          summary = null;
          loadError = "";
          updateBadge();
          updateStarCorner();
          renderOpenPanel();
          return;
        }
        if (!res.ok) {
          loadError = "暂时无法读取成长小岛数据，请稍后再试。";
          renderOpenPanel();
          return;
        }
        const payload = await res.json();
        authRequired = false;
        loadError = "";
        summary = payload?.data || null;
        if (summary?.child?.id) childId = summary.child.id;
        if (summary?.island?.style && openStationId !== "studio") {
          draftStyle = normalizeStyle(summary.island.style);
        }
        updateBadge();
        updateStarCorner();
        syncAngler();
        renderOpenPanel();
      } catch {
        if (!disposed) {
          loadError = "网络连接暂时不稳定，请稍后重试。";
          renderOpenPanel();
        }
      }
    }

    const CLONE_FIRST_DELAY_MS = 18000;
    const CLONE_REPEAT_DELAY_MS = 28000;
    const MAX_SESSION_CLONE_PRACTICE = 20;

    let cloneLastCatchAt = performance.now();
    let clonePracticeCount = 0;

    function syncAngler() {
      const fish = summary?.fishing;
      api.world?.angler?.setEnabled?.(fish?.autoFishingEnabled !== false);
      api.world?.angler?.setRodTier?.(fish?.currentRod?.tier ?? 1);
    }

    function resetCloneCycle() {
      cloneLastCatchAt = performance.now();
      clonePracticeCount = 0;
    }

    function maybeShowOfflineNotice() {
      const oc = summary?.fishing?.recentOfflineCatch;
      if (!oc || !summary?.child?.id) return;
      const seenKey = `island-offline-fish-seen-${summary.child.id}-${oc.id}`;
      if (offlineBannerShownId === seenKey) return;
      try {
        if (localStorage.getItem(seenKey) === "1") {
          offlineBannerShownId = seenKey;
          return;
        }
        localStorage.setItem(seenKey, "1");
      } catch {}
      offlineBannerShownId = seenKey;
      const starsText = oc.stars_awarded > 0 ? `获得 +${oc.stars_awarded} ★` : "已收录鱼类图鉴";
      showAutoFishToast(`🎣 离线自动代钓（${String(oc.day).slice(0, 10)}）：${oc.fish_name}（${oc.size_cm}cm），${starsText}！`, 6500);
    }

    async function triggerCloneCatch(isPractice) {
      try {
        const got = await castFishing(isPractice, { source: "idle_auto" });
        if (got) {
          if (isPractice) clonePracticeCount += 1;
          const tail = got.stars_awarded > 0 ? `获得 +${got.stars_awarded} ★！` : "已收录鱼类图鉴";
          showAutoFishToast(
            `${got.is_rewarded ? "🎣 钓鱼分身钓起：" : "🎣 分身练杆钓起："}${got.fish_name}（${got.size_cm} cm · ${formatWeight(got.weight_g)}），${tail}`,
            5500,
          );
        }
      } finally {
        cloneLastCatchAt = performance.now();
      }
    }

    updateBadge();
    updateStarCorner();
    syncAngler();
    maybeShowOfflineNotice();

    const offVoice = subscribeVoice(() => {
      syncVoiceButton();
      renderOpenPanel();
    });

    const offBoundary = api.events.on("boundaryBlocked", showBoundaryBlockedToast);
    const offOpen = api.events.on("pageOpen", ({ id }) => {
      openStationId = id;
      if (id === "studio" && summary?.island?.style) {
        draftStyle = normalizeStyle(summary.island.style);
        studioError = "";
        studioSuccess = "";
      }
      renderOpenPanel();
    });
    const offClose = api.events.on("pageClose", () => {
      openStationId = null;
      confirmCharId = null;
      cloneLastCatchAt = performance.now();
    });

    const onVisibility = () => {
      if (document.visibilityState === "visible" && !disposed) {
        cloneLastCatchAt = performance.now();
        void refreshSummary();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    const poll = setInterval(() => {
      if (document.visibilityState === "visible" && !disposed) void refreshSummary();
    }, 30000);

    api.onDispose(() => {
      disposed = true;
      clearInterval(poll);
      clearTimeout(boundaryHideTimer);
      clearTimeout(autoFishHideTimer);
      document.removeEventListener("visibilitychange", onVisibility);
      offVoice?.();
      offBoundary?.();
      offOpen?.();
      offClose?.();
    });

    return {
      update() {
        maybeShowOfflineNotice();
        const fish = summary?.fishing;
        const panelOpen = !!document.getElementById("panel")?.open;
        const paused =
          disposed ||
          document.hidden ||
          panelOpen ||
          authRequired ||
          castingFishing ||
          !fish ||
          fish.autoFishingEnabled === false ||
          api.rig?.introActive ||
          (summary?.viewerMode === "child" && summary?.child?.id !== childId);

        if (paused) {
          if (!castingFishing) cloneLastCatchAt = performance.now();
          return;
        }

        const isPractice = !fish.canRewardToday;
        if (isPractice && clonePracticeCount >= MAX_SESSION_CLONE_PRACTICE) {
          return;
        }
        const now = performance.now();
        const waitMs = clonePracticeCount > 0 ? CLONE_REPEAT_DELAY_MS : CLONE_FIRST_DELAY_MS;
        if (now - cloneLastCatchAt < waitMs) return;

        cloneLastCatchAt = now;
        void triggerCloneCatch(isPractice);
      },
    };
  },
};

export { plugin as default };
