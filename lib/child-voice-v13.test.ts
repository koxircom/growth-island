import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CHILD_AUDIO } from "./child-audio-manifest";
import {
  BACKFILL_HELP_VOICE,
  DUAL_SYNC_HELP_VOICE,
  FOCUS_MODE_HELP_VOICE,
  PLAY_MODE_HELP_VOICE,
  PLAY_STARTED_VOICE,
  TIMER_INTRO_VOICE,
} from "./play-agreement";

describe("child-v13 audio manifest and WAV assets", () => {
  it("registers all 6 v1.4.0 timer & backfill child prompts pointing to non-empty WAV files", () => {
    const expected: Record<string, string> = {
      [TIMER_INTRO_VOICE]: "/audio/child-v13/timer_intro.wav",
      [PLAY_MODE_HELP_VOICE]: "/audio/child-v13/play_mode_help.wav",
      [FOCUS_MODE_HELP_VOICE]: "/audio/child-v13/focus_mode_help.wav",
      [DUAL_SYNC_HELP_VOICE]: "/audio/child-v13/dual_sync_help.wav",
      [BACKFILL_HELP_VOICE]: "/audio/child-v13/backfill_help.wav",
      [PLAY_STARTED_VOICE]: "/audio/child-v13/play_started.wav",
    };
    for (const [text, url] of Object.entries(expected)) {
      expect(CHILD_AUDIO[text]).toBe(url);
      const diskPath = join(process.cwd(), "public", url.slice(1));
      expect(existsSync(diskPath)).toBe(true);
      expect(statSync(diskPath).size).toBeGreaterThan(30000);
    }
  });
});
