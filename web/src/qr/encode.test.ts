import { describe, expect, it } from "vitest";
import { encodeQr } from "./encode";

describe("encodeQr", () => {
  it.each([
    [1, 21],
    [14, 21],
    [15, 25],
    [84, 37],
    [180, 53],
    [213, 57],
  ])("puts %i bytes in a square of %i", (length, size) => {
    const modules = encodeQr("a".repeat(length));
    expect(modules).toHaveLength(size);
    for (const row of modules) expect(row).toHaveLength(size);
  });

  it("refuses text that does not fit", () => {
    expect(() => encodeQr("a".repeat(214))).toThrow();
  });
});
