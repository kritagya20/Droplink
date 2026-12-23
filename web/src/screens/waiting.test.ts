import { describe, expect, it } from "vitest";
import { LONG_SECONDS, wakingAdvice, wakingLine } from "./waiting";

describe("waiting for the server", () => {
  it("changes its line every five seconds, and starts with the reason", () => {
    expect(wakingLine(0)).toBe("Waking our server…");
    expect(wakingLine(4)).toBe(wakingLine(0));
    expect(wakingLine(5)).not.toBe(wakingLine(4));
    for (let second = 0; second < 300; second++) expect(wakingLine(second)).not.toBe("");
  });

  it("stops joking and changes its advice when it takes too long", () => {
    expect(wakingAdvice(LONG_SECONDS - 1)).toBe(wakingAdvice(0));
    expect(wakingAdvice(LONG_SECONDS)).toContain("longer than usual");
    expect(wakingLine(LONG_SECONDS)).toBe("Still trying…");
    expect(wakingLine(LONG_SECONDS + 60)).toBe("Still trying…");
  });
});
