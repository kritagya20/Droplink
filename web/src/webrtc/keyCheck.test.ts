import { describe, expect, it } from "vitest";
import { checkProof, fingerprintOf, makeProof, newSecret } from "./keyCheck";

const print = (byte: string) => Array(32).fill(byte).join(":");
const sdp = (...lines: string[]) => ["v=0", "m=application 9 UDP/DTLS/SCTP webrtc-datachannel", ...lines, ""].join("\r\n");

describe("fingerprintOf", () => {
  it("finds the key, in one form", () => {
    expect(fingerprintOf(sdp(`a=fingerprint:sha-256 ${print("ab")}`))).toBe(print("AB"));
  });

  it.each([
    ["none", sdp()],
    ["two different keys", sdp(`a=fingerprint:sha-256 ${print("AA")}`, `a=fingerprint:sha-256 ${print("BB")}`)],
    ["a second key with another hash", sdp(`a=fingerprint:sha-256 ${print("AA")}`, `a=fingerprint:sha-1 ${print("BB")}`)],
    ["a weak hash", sdp("a=fingerprint:sha-1 AA:BB")],
    ["a short key", sdp("a=fingerprint:sha-256 AA:BB")],
    ["an extra video line", sdp(`a=fingerprint:sha-256 ${print("AA")}`, "m=video 9 UDP/TLS/RTP/SAVPF 96")],
    ["nothing at all", ""],
  ])("refuses %s", (_name, text) => {
    expect(() => fingerprintOf(text)).toThrow();
  });
});

describe("the key check", () => {
  const seen = { creator: print("AA"), joiner: print("BB") };

  it("accepts a proof about the same keys", async () => {
    const secret = newSecret();
    const proof = await makeProof(secret, "creator", seen);
    expect(proof).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await checkProof(secret, "creator", seen, proof)).toBe(true);
  });

  it("notices every kind of tampering", async () => {
    const secret = newSecret();
    const proof = await makeProof(secret, "creator", seen);
    const swapped = { ...seen, joiner: print("CC") };
    expect(await checkProof(secret, "creator", swapped, proof)).toBe(false);
    expect(await checkProof(secret, "creator", { creator: seen.joiner, joiner: seen.creator }, proof)).toBe(false);
    expect(await checkProof(newSecret(), "creator", seen, proof)).toBe(false);
    // A proof sent back to its maker must not count.
    expect(await checkProof(secret, "joiner", seen, proof)).toBe(false);
  });

  it("makes a new 128-bit secret each time", () => {
    const made = new Set(Array.from({ length: 1000 }, newSecret));
    expect(made.size).toBe(1000);
    for (const secret of made) expect(secret).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });
});
