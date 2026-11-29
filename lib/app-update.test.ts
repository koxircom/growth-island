import { describe, expect, it } from "vitest";
import { isNewerVersion } from "./app-update";

describe("isNewerVersion", () => {
  it("returns true when server version is strictly higher", () => {
    expect(isNewerVersion("1.3.1", "1.3.0")).toBe(true);
    expect(isNewerVersion("1.10.0", "1.9.9")).toBe(true);
    expect(isNewerVersion("2.0.0", "1.9.9")).toBe(true);
  });

  it("returns false when versions match", () => {
    expect(isNewerVersion("1.3.1", "1.3.1")).toBe(false);
  });

  it("returns false when server version is older", () => {
    expect(isNewerVersion("1.2.9", "1.3.0")).toBe(false);
    expect(isNewerVersion("1.3.0", "1.3.1")).toBe(false);
  });

  it("returns false for invalid or non-semver input", () => {
    expect(isNewerVersion("", "1.3.0")).toBe(false);
    expect(isNewerVersion(null, "1.3.0")).toBe(false);
    expect(isNewerVersion("v1.3.1", "1.3.0")).toBe(false);
    expect(isNewerVersion("1.3.1", "bad")).toBe(false);
    expect(isNewerVersion("1.3.1-beta", "1.3.0")).toBe(false);
  });
});
