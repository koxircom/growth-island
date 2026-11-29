const STORAGE_KEY = "island-child-voice-v1";

export const WORLD_VOICE_URLS = {
  station_tasks: "/audio/child-v14/station_tasks.wav",
  station_jar: "/audio/child-v14/station_jar.wav",
  station_rewards: "/audio/child-v14/station_rewards.wav",
  station_tower: "/audio/child-v14/station_tower.wav",
  station_fishing: "/audio/child-v14/station_fishing.wav",
  station_mobs: "/audio/child-v14/station_mobs.wav",
  station_badges: "/audio/child-v14/station_badges.wav",
  station_garden: "/audio/child-v14/station_garden.wav",
  station_studio: "/audio/child-v14/station_studio.wav",
  station_home: "/audio/child-v14/station_home.wav",
  boundary_locked: "/audio/child-v14/boundary_locked.wav",
  teleport_go: "/audio/child-v14/teleport_go.wav",
  studio_saved: "/audio/child-v14/studio_saved.wav",
  fish_star_win: "/audio/child-v14/fish_star_win.wav",
  fish_common: "/audio/child-v14/fish_common.wav",
  mob_bought: "/audio/child-v14/mob_bought.wav",
  saved: "/audio/child-v1/saved.wav",
  checkin_pending: "/audio/child-v3/checkin_pending.wav",
  failure: "/audio/child-v1/failure.wav",
  retry: "/audio/child-v1/retry.wav",
  stars: "/audio/child-v1/stars.wav",
  pending_synthesis: "/audio/child-v5/pending.wav",
  unavailable: "/audio/child-v5/unavailable.wav",
};

export const STATIC_HABIT_AUDIO = {
  "主动开始写作业": "/audio/child-v7/template-00.wav",
  "完成一段专注学习": "/audio/child-v7/template-01.wav",
  "到时间主动结束游戏": "/audio/child-v7/template-02.wav",
  "整理玩具或书桌": "/audio/child-v7/template-03.wav",
  "自主阅读": "/audio/child-v7/template-04.wav",
  "按时睡觉": "/audio/child-v7/template-05.wav",
  "运动或户外活动": "/audio/child-v7/template-06.wav",
  "睡觉": "/audio/child-v7/habit-00.wav",
  "看望爷爷": "/audio/child-v7/habit-01.wav",
  "自己穿好衣服": "/audio/child-v7/habit-02.wav",
  "早晨刷牙、洗脸": "/audio/child-v7/habit-03.wav",
  "水杯、书包放到门口": "/audio/child-v7/habit-04.wav",
  "玩好后送玩具回家": "/audio/child-v7/habit-05.wav",
  "完成一件小家务": "/audio/child-v7/habit-06.wav",
  "坐在餐桌前吃饭": "/audio/child-v7/habit-07.wav",
  "睡前刷牙、洗脸": "/audio/child-v7/habit-08.wav",
  "到约定时间开始睡前准备": "/audio/child-v7/habit-09.wav",
  "刷牙": "/audio/child-v7/habit-10.wav",
  "洗脸": "/audio/child-v7/habit-11.wav",
  "吃饭": "/audio/child-v7/habit-12.wav",
  "整理书包": "/audio/child-v7/habit-13.wav",
  "收拾玩具": "/audio/child-v7/habit-14.wav",
  "阅读": "/audio/child-v7/habit-15.wav",
  "写作业": "/audio/child-v7/habit-16.wav",
  "运动": "/audio/child-v7/habit-17.wav",
  "喝水": "/audio/child-v7/habit-18.wav",
};

export function matchRewardAudioUrl(rewardName) {
  const name = String(rewardName || "");
  if (name.includes("军旗")) return "/audio/child-v8/reward_junqi.wav";
  if (name.includes("故事")) return "/audio/child-v8/reward_story.wav";
  if (name.includes("电视")) return "/audio/child-v8/reward_tv20.wav";
  if (/switch/i.test(name)) return "/audio/child-v8/reward_switch60.wav";
  if (name.includes("限额")) return "/audio/child-v8/reward_money_limit.wav";
  if (name.includes("零花钱")) return "/audio/child-v8/reward_money2.wav";
  return null;
}

let currentAudio = null;
let currentKey = null;
let generation = 0;
const listeners = new Set();

function notify() {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      /* ignore */
    }
  }
}

export function getVoiceSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : true,
        volume:
          typeof parsed.volume === "number" && Number.isFinite(parsed.volume)
            ? Math.max(0, Math.min(1, parsed.volume))
            : 0.7,
      };
    }
  } catch {
    /* ignore storage errors */
  }
  return { enabled: true, volume: 0.7 };
}

export function setVoiceEnabled(enabled) {
  const cur = getVoiceSettings();
  const next = { enabled: Boolean(enabled), volume: cur.volume > 0 ? cur.volume : 0.7 };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  if (!next.enabled) stopWorldVoice();
  else notify();
  return next;
}

export function stopWorldVoice() {
  generation++;
  if (currentAudio) {
    try {
      currentAudio.pause();
      currentAudio.src = "";
    } catch {
      /* ignore */
    }
    currentAudio = null;
  }
  currentKey = null;
  notify();
}

export function activeVoiceKey() {
  return currentKey;
}

export function subscribeVoice(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function playAudioUrl(url, key = url, { toggle = false } = {}) {
  if (toggle && currentKey === key && currentAudio) {
    stopWorldVoice();
    return false;
  }
  const settings = getVoiceSettings();
  if (!settings.enabled || settings.volume <= 0 || document.visibilityState === "hidden") {
    return false;
  }
  stopWorldVoice();
  const own = generation;
  currentKey = key;
  try {
    const audio = new Audio(url);
    audio.volume = settings.volume;
    currentAudio = audio;
    audio.onended = () => {
      if (own === generation && currentAudio === audio) {
        currentAudio = null;
        currentKey = null;
        notify();
      }
    };
    audio.onerror = () => {
      if (own === generation && currentAudio === audio) {
        currentAudio = null;
        currentKey = null;
        notify();
      }
    };
    const p = audio.play();
    if (p && typeof p.catch === "function") {
      p.catch(() => {
        if (own === generation && currentAudio === audio) {
          currentAudio = null;
          currentKey = null;
          notify();
        }
      });
    }
    notify();
    return true;
  } catch {
    currentAudio = null;
    currentKey = null;
    notify();
    return false;
  }
}

export function playWorldPrompt(key, opts = {}) {
  const url = WORLD_VOICE_URLS[key];
  if (!url) return false;
  return playAudioUrl(url, key, opts);
}

export async function playHabitVoice(task, childId) {
  const key = `habit:${task.id}`;
  if (currentKey === key && currentAudio) {
    stopWorldVoice();
    return;
  }
  const cleanName = String(task.name || "").trim();
  if (Object.hasOwn(STATIC_HABIT_AUDIO, cleanName)) {
    playAudioUrl(STATIC_HABIT_AUDIO[cleanName], key);
    return;
  }
  const settings = getVoiceSettings();
  if (!settings.enabled || settings.volume <= 0 || !task.id || !childId) return;

  const own = ++generation;
  stopWorldVoice();
  generation = own;
  currentKey = key;
  notify();

  try {
    const res = await fetch("/api/habit-voice", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ habit_id: task.id, child_id: childId }),
    });
    if (own !== generation) return;
    if (!res.ok) {
      currentKey = null;
      notify();
      return;
    }
    const payload = await res.json().catch(() => null);
    if (own !== generation) return;
    if (payload?.data?.state === "ready" && payload.data.audio_base64) {
      const b64 = String(payload.data.audio_base64).replace(/\s/g, "");
      playAudioUrl(`data:audio/wav;base64,${b64}`, key);
    } else if (payload?.data?.state === "pending" || payload?.data?.state === "leased") {
      playWorldPrompt("pending_synthesis");
    } else {
      playWorldPrompt("unavailable");
    }
  } catch {
    if (own === generation) {
      currentKey = null;
      notify();
    }
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") stopWorldVoice();
  });
}
