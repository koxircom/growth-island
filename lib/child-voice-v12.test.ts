import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ALTITUDE_CLIMB_VOICE, BADGE_UNLOCKED_VOICE } from "./badges";
import { CHILD_AUDIO } from "./child-audio-manifest";
import { STREAK_ALMOST_VOICE } from "./habit-streak";
import { JAR_TAP_VOICE } from "./star-jar";

describe("child-v12 audio manifest and WAV assets", () => {
  it("registers all 4 v1.1.0 child prompts pointing to non-empty WAV files", () => {
    const expected: Record<string, string> = {
      [JAR_TAP_VOICE]: "/audio/child-v12/jar_tap.wav",
      [STREAK_ALMOST_VOICE]: "/audio/child-v12/streak_almost.wav",
      [BADGE_UNLOCKED_VOICE]: "/audio/child-v12/badge_unlocked.wav",
      [ALTITUDE_CLIMB_VOICE]: "/audio/child-v12/altitude_climb.wav",
    };
    for (const [text, url] of Object.entries(expected)) {
      expect(CHILD_AUDIO[text]).toBe(url);
      const diskPath = join(process.cwd(), "public", url.slice(1));
      expect(existsSync(diskPath)).toBe(true);
      expect(statSync(diskPath).size).toBeGreaterThan(50000);
    }
  });
});
