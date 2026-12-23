import { afterEach, describe, expect, it, vi } from "vitest";
import { savedTheme, themeAfterPress } from "./theme";

const storage = (value: string | null) => vi.stubGlobal("localStorage", { getItem: () => value });

describe("savedTheme", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("returns the remembered choice", () => {
    storage("dark");
    expect(savedTheme()).toBe("dark");
  });

  it("follows the device when nothing useful is stored", () => {
    for (const value of [null, "", "purple"]) {
      storage(value);
      expect(savedTheme()).toBe("auto");
    }
  });

  it("follows the device when storage is blocked", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
    });
    expect(savedTheme()).toBe("auto");
  });
});

describe("themeAfterPress", () => {
  it("remembers a choice that differs from the device", () => {
    expect(themeAfterPress(false, false)).toBe("dark");
    expect(themeAfterPress(true, true)).toBe("light");
  });

  it("follows the device again when the choice matches it", () => {
    expect(themeAfterPress(true, false)).toBe("auto");
    expect(themeAfterPress(false, true)).toBe("auto");
  });
});
