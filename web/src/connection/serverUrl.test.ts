import { describe, expect, it } from "vitest";
import { websocketUrl } from "./serverUrl";

describe("websocketUrl", () => {
  it("turns https into wss and adds /ws", () => {
    expect(websocketUrl("https://droplink-server.onrender.com")).toBe("wss://droplink-server.onrender.com/ws");
  });

  it("turns http into ws for local development", () => {
    expect(websocketUrl("http://localhost:8080")).toBe("ws://localhost:8080/ws");
  });

  it("accepts a trailing slash and surrounding spaces", () => {
    expect(websocketUrl("  https://example.com/  ")).toBe("wss://example.com/ws");
  });

  it.each([undefined, "", "   "])("refuses a missing setting (%j)", (value) => {
    expect(() => websocketUrl(value)).toThrow("not set");
  });

  it.each([
    "example.com",
    "ftp://example.com",
    "javascript:alert(1)",
    "https://example.com/api",
    "https://example.com?x=1",
    "https://example.com#x",
    "https://user:pass@example.com",
  ])("refuses %s", (value) => {
    expect(() => websocketUrl(value)).toThrow();
  });
});
