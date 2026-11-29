import { getChildVoiceSettings } from "./child-voice";

const soundAllowed = () => {
  const settings = getChildVoiceSettings();
  return settings.enabled && settings.volume > 0;
};

let context: AudioContext | null = null;
let enabled = false;
let explicitlyMuted = false;

let ringing = false;
let loopTimer: ReturnType<typeof setInterval> | null = null;
let autoStopTimer: ReturnType<typeof setTimeout> | null = null;
const alarmListeners = new Set<(active: boolean) => void>();

function notifyAlarmListeners() {
  for (const listener of alarmListeners) {
    try {
      listener(ringing);
    } catch {}
  }
}

/** Call in the click handler before awaiting a network request: iPad needs a user gesture. */
export async function enableCountdownSound(explicit = true): Promise<boolean> {
  if (!soundAllowed() || (!explicit && explicitlyMuted)) return false;
  if (explicit) explicitlyMuted = false;
  try {
    const Ctor =
      globalThis.AudioContext ||
      (globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return false;
    if (!context || context.state === "closed") context = new Ctor();
    if (context.state !== "running") await context.resume();
    enabled = context.state === "running";
    return enabled;
  } catch {
    enabled = false;
    return false;
  }
}

export function muteCountdownSound() {
  enabled = false;
  explicitlyMuted = true;
  stopCountdownAlarm();
}

export function countdownSoundEnabled() {
  return soundAllowed() && enabled && context?.state === "running";
}

export function playCountdownSound(): boolean {
  if (!soundAllowed() || !enabled || !context || context.state !== "running") return false;
  try {
    const start = context.currentTime;
    for (let index = 0; index < 3; index++) {
      const tone = context.createOscillator(),
        volume = context.createGain();
      tone.type = "sine";
      tone.frequency.value = index === 2 ? 880 : 660;
      volume.gain.setValueAtTime(0, start + index * 0.4);
      volume.gain.linearRampToValueAtTime(0.38, start + index * 0.4 + 0.02);
      volume.gain.exponentialRampToValueAtTime(0.001, start + index * 0.4 + 0.28);
      tone.connect(volume);
      volume.connect(context.destination);
      tone.start(start + index * 0.4);
      tone.stop(start + index * 0.4 + 0.3);
      tone.onended = () => {
        tone.disconnect();
        volume.disconnect();
      };
    }
    return true;
  } catch {
    return false;
  }
}

function vibrateSafe(pattern: number | number[]) {
  try {
    const nav = globalThis.navigator as
      | (Navigator & { userActivation?: { hasBeenActive?: boolean } })
      | undefined;
    const ua = nav?.userActivation;
    if (!ua || ua.hasBeenActive) {
      nav?.vibrate?.(pattern);
    }
  } catch {}
}

/** Play one bright 3-note dual-oscillator alarm burst plus mobile vibration. */
export function playAlarmChimeOnce(): boolean {
  if (!soundAllowed()) return false;
  vibrateSafe([350, 160, 350, 160, 480]);
  if (!enabled || !context) return false;
  try {
    if (context.state === "suspended") {
      void context.resume?.().catch(() => {});
    }
    if (context.state !== "running") return false;
    const start = context.currentTime;
    const freqs = [880, 1046.5, 1318.5];
    freqs.forEach((freq, index) => {
      if (!context) return;
      const offset = index * 0.28;
      const tri = context.createOscillator();
      const sine = context.createOscillator();
      const volume = context.createGain();
      tri.type = "triangle";
      sine.type = "sine";
      tri.frequency.value = freq;
      sine.frequency.value = freq * 1.5;
      volume.gain.setValueAtTime(0, start + offset);
      volume.gain.linearRampToValueAtTime(0.42, start + offset + 0.02);
      volume.gain.exponentialRampToValueAtTime(0.001, start + offset + 0.25);
      tri.connect(volume);
      sine.connect(volume);
      volume.connect(context.destination);
      tri.start(start + offset);
      sine.start(start + offset);
      tri.stop(start + offset + 0.27);
      sine.stop(start + offset + 0.27);
      tri.onended = () => {
        tri.disconnect();
        sine.disconnect();
        volume.disconnect();
      };
    });
    return true;
  } catch {
    return false;
  }
}

/** Start a looping alarm until stopped manually or maxDurationMs elapses (default 90s). */
export function startCountdownAlarm(opts?: { maxDurationMs?: number }): boolean {
  if (!soundAllowed()) {
    stopCountdownAlarm();
    return false;
  }
  stopCountdownAlarm();
  const maxDurationMs = opts?.maxDurationMs ?? 90000;
  ringing = true;
  notifyAlarmListeners();
  playAlarmChimeOnce();
  loopTimer = setInterval(() => {
    if (!soundAllowed()) {
      stopCountdownAlarm();
      return;
    }
    playAlarmChimeOnce();
  }, 1800);
  if (maxDurationMs > 0) {
    autoStopTimer = setTimeout(() => {
      stopCountdownAlarm();
    }, maxDurationMs);
  }
  return true;
}

export function stopCountdownAlarm(): void {
  if (loopTimer !== null) {
    clearInterval(loopTimer);
    loopTimer = null;
  }
  if (autoStopTimer !== null) {
    clearTimeout(autoStopTimer);
    autoStopTimer = null;
  }
  vibrateSafe(0);
  if (ringing) {
    ringing = false;
    notifyAlarmListeners();
  }
}

export function isCountdownAlarmRinging(): boolean {
  return ringing;
}

export function subscribeCountdownAlarm(fn: (active: boolean) => void): () => void {
  alarmListeners.add(fn);
  return () => {
    alarmListeners.delete(fn);
  };
}

export async function previewCountdownAlarm(): Promise<boolean> {
  const ready = await enableCountdownSound(true);
  if (!ready) return false;
  return playAlarmChimeOnce();
}
