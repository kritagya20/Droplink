import { describe, expect, it } from "vitest";
import { securityHeaders } from "./securityHeaders";

describe("securityHeaders", () => {
  const file = securityHeaders("https://server.example");

  it("allows connections only to our server", () => {
    expect(file).toContain("connect-src https://server.example wss://server.example;");
    expect(file).toContain("font-src 'self';");
    expect(file).toContain("default-src 'none'");
    expect(file).toContain("frame-ancestors 'none'");
    expect(file).not.toMatch(/unsafe|\*[^\n]/);
  });

  it("keeps every line under Cloudflare's 2,000 character limit", () => {
    for (const line of file.split("\n")) expect(line.length).toBeLessThan(2000);
  });

  it("refuses to build without a server address", () => {
    expect(() => securityHeaders(undefined)).toThrow();
  });
});
