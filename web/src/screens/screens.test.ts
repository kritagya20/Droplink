import { describe, expect, it } from "vitest";
import type { PairedState } from "../connection/session";
import type { Slot } from "../transfer/transfer";
import { endText } from "./endReasons";
import { lossOnLeave } from "./leaving";
import { problemWith } from "./pickFile";
import { sceneOf, tabTitle } from "./scene";
import { sizeText } from "./sizeText";
import { addSample, timeLeft } from "./timeLeft";

const paired = (slot: Slot, direct: PairedState["direct"] = "connected"): PairedState => ({
  kind: "paired",
  role: "creator",
  direct,
  verified: true,
  peerOnline: true,
  transfer: { slot, last: null, next: null, received: null },
});
const moving = (kind: "sending" | "receiving", percent: number): Slot => ({ kind, name: "a.txt", size: 100, percent });

describe("the picture", () => {
  it("is tight only when the devices really are connected", () => {
    expect(sceneOf({ kind: "idle" })).toMatchObject({ string: "loose", other: "expected", mood: "calm" });
    expect(sceneOf(paired({ kind: "free" }, "connecting"))).toMatchObject({ string: "slack", mood: "calm" });
    expect(sceneOf(paired({ kind: "free" }, "stuck"))).toMatchObject({ string: "cut", mood: "trouble" });
    expect(sceneOf(paired({ kind: "free" }))).toMatchObject({ string: "tight", mood: "connected", parcel: null });
  });

  it("raises the alarm for a problem, not for a goodbye", () => {
    expect(sceneOf({ kind: "ended", reason: "peer_left", received: null }).mood).toBe("calm");
    expect(sceneOf({ kind: "ended", reason: "key_mismatch", received: null }).mood).toBe("trouble");
  });

  it("moves the file away from the sender and towards the receiver", () => {
    expect(sceneOf(paired(moving("sending", 25))).parcel).toBe(0.25);
    expect(sceneOf(paired(moving("receiving", 25))).parcel).toBe(0.75);
  });

  it("puts news in the tab's title", () => {
    expect(tabTitle({ kind: "idle" })).toBe("Droplink");
    expect(tabTitle(paired(moving("sending", 43)))).toBe("43% · Droplink");
  });
});

describe("disconnecting", () => {
  const received = { url: "blob:1", name: "a.txt", size: 1 };
  const withFile = { ...paired({ kind: "free" }) };
  withFile.transfer = { ...withFile.transfer, received };

  it("asks first only when something would be lost", () => {
    expect(lossOnLeave(paired({ kind: "free" }), null)).toBeNull();
    expect(lossOnLeave(paired(moving("sending", 5)), null)).toContain("on its way");
    expect(lossOnLeave(paired(moving("receiving", 5)), null)).toContain("arriving");
    expect(lossOnLeave(withFile, null)).toContain("not saved");
    expect(lossOnLeave(withFile, "blob:0")).toContain("not saved");
    expect(lossOnLeave(withFile, "blob:1")).toBeNull();
  });
});

it("marks the line as checked only for a direct, verified connection", () => {
  expect(sceneOf(paired({ kind: "free" })).checked).toBe(true);
  expect(sceneOf({ ...paired({ kind: "free" }), verified: false }).checked).toBe(false);
  expect(sceneOf(paired({ kind: "free" }, "connecting")).checked).toBeNull();
});

describe("time left", () => {
  const after = (seconds: number, bytes: number, size = 50_000_000) =>
    timeLeft([{ at: 0, bytes: 0 }, { at: seconds * 1000, bytes }], size);
  it.each([
    ["too early to tell", after(1, 1_000_000), ""],
    ["no progress", after(5, 0), ""],
    ["nearly done", after(10, 45_000_000), ""],
    ["seconds, rounded up", after(4, 10_000_000), "about 20 seconds left"],
    ["a minute", after(5, 4_300_000), "about a minute left"],
    ["minutes", after(5, 1_000_000), "about 5 minutes left"],
  ])("says the right thing: %s", (_, text, expected) => expect(text).toBe(expected));

  it("forgets old speeds", () => {
    const samples = addSample([{ at: 0, bytes: 0 }, { at: 9_000, bytes: 10 }], { at: 10_000, bytes: 20 });
    expect(samples.map((s) => s.at)).toEqual([9_000, 10_000]);
  });
});

describe("choosing a file", () => {
  it("explains what is wrong before anything starts", () => {
    expect(problemWith([{ size: 50_000_000 }])).toBe("");
    expect(problemWith([{ size: 1 }, { size: 1 }])).toContain("One file at a time");
    expect(problemWith([{ size: 0 }])).toContain("empty");
    expect(problemWith([{ size: 82_000_000 }])).toContain("82.0 MB");
    expect(sizeText(999_999)).toBe("1.0 MB");
  });
});

it("has an answer for every reason, known or not", () => {
  expect(endText("peer_left").title).toBe("They hung up");
  expect(endText("constructor").title).toBe("Something went wrong");
});
