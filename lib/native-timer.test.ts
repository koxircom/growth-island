import { describe, expect, it } from "vitest";
import {
  buildAndroidTimerIntentUrl,
  buildIosShortcutTimerUrl,
  buildNativeTimerLink,
  DEFAULT_IOS_SHORTCUT_NAME,
  detectTimerDevice,
} from "./native-timer";

describe("native device timer links", () => {
  it("detects Xiaomi Android, iPhone, iPadOS desktop-mode Safari, and desktop platforms", () => {
    expect(
      detectTimerDevice(
        "Mozilla/5.0 (Linux; Android 14; 23116PN5BC Build/UKQ1) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36",
        5,
      ),
    ).toBe("android");
    expect(
      detectTimerDevice(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
        5,
      ),
    ).toBe("ios");
    expect(
      detectTimerDevice(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.5 Safari/605.1.15",
        5,
      ),
    ).toBe("ios");
    expect(
      detectTimerDevice(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0.0.0 Safari/537.36",
        0,
      ),
    ).toBe("desktop");
  });

  it("builds Android SET_TIMER intent and Apple Shortcuts timer URLs safely", () => {
    const androidUrl = buildAndroidTimerIntentUrl(1200, "星星专注");
    expect(androidUrl).toContain("action=android.intent.action.SET_TIMER");
    expect(androidUrl).toContain("i.android.intent.extra.alarm.LENGTH=1200");
    expect(androidUrl).toContain(`S.android.intent.extra.alarm.MESSAGE=${encodeURIComponent("星星专注")}`);

    const iosUrl = buildIosShortcutTimerUrl(901);
    expect(iosUrl).toBe(
      `shortcuts://run-shortcut?name=${encodeURIComponent(DEFAULT_IOS_SHORTCUT_NAME)}&input=text&text=16`,
    );

    const desktopLink = buildNativeTimerLink("desktop", 300, "看电视");
    expect(desktopLink.url).toBeNull();
    expect(desktopLink.minutes).toBe(5);
  });
});
