import { describe, expect, it } from "vitest";
import { newSecret } from "../webrtc/keyCheck";
import { inviteLink, normalizeCode, parseInviteHash, parseTyped } from "./invite";

const secret = "abcdefghijklmnopqrst-_";

describe("codes", () => {
  it.each([
    ["7KQ2M9XA", "7KQ2M9XA"],
    [" 7kq2-m9xa ", "7KQ2M9XA"],
    ["oOiIlL00", "00111100"],
    ["7KQ2M9X", null],
    ["7KQ2M9XAA", null],
    ["7KQ2M9XU", null],
    ["7KQ2M9Xſ", null],
    ["", null],
  ])("reads %s", (typed, want) => {
    expect(normalizeCode(typed)).toBe(want);
  });
});

describe("invitation links", () => {
  it("survives the round trip", () => {
    const made = newSecret();
    const link = inviteLink("https://droplink.example/", "7KQ2M9XA", made);
    expect(new URL(link).search).toBe("");
    expect(parseInviteHash(new URL(link).hash)).toEqual({ code: "7KQ2M9XA", secret: made });
  });

  it.each(["", "#", "#7KQ2M9XA", `#7KQ2M9XA.${secret}x`, "#7KQ2M9XA.short", `#BAD.${secret}`, `#7KQ2M9XA.${secret}.x`])(
    "refuses %s rather than dropping the secret",
    (hash) => {
      expect(parseInviteHash(hash)).toBeNull();
    },
  );

  it("accepts a pasted link where a code is expected", () => {
    expect(parseTyped(`https://droplink.example/#7KQ2M9XA.${secret} `)).toEqual({ code: "7KQ2M9XA", secret });
    expect(parseTyped("7kq2-m9xa")).toEqual({ code: "7KQ2M9XA", secret: null });
    expect(parseTyped("https://droplink.example/#7KQ2M9XA.cut")).toBeNull();
  });
});
