import { afterEach, describe, expect, it, vi } from "vitest";
import { savedTheme } from "./theme";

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
