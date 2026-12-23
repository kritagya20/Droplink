import { describe, expect, it } from "vitest";
import { isTrouble, troubleText } from "./trouble";

describe("when Droplink itself does not work", () => {
  it("is only about our service, never about a person or an invitation", () => {
    for (const reason of ["unreachable", "server_full", "new_rooms_off"]) expect(isTrouble(reason)).toBe(true);
    for (const reason of ["denied", "peer_left", "key_mismatch", "room_not_found", "room_over"]) expect(isTrouble(reason)).toBe(false);
  });

  it("does not blame us for a device that is offline", () => {
    expect(troubleText("unreachable", false, "checking").title).toBe("You are offline");
    expect(troubleText("unreachable", true, "checking").title).toBe("Something is wrong on our side");
  });

  it("promises to keep checking only while it does", () => {
    expect(troubleText("unreachable", true, "checking").next).toContain("every 30 seconds");
    expect(troubleText("unreachable", true, "gaveUp").next).toContain("stopped checking");
    expect(troubleText("unreachable", true, "back").title).toBe("We are back");
  });
});
