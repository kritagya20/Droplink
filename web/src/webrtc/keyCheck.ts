import type { Role } from "../protocol/server";

/** The key fingerprints one browser saw for both devices. */
export interface Fingerprints {
  creator: string;
  joiner: string;
}

/** Makes the 128-bit secret that only travels inside the link. */
export function newSecret(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
}

/** Finds the one key fingerprint in a connection description, or throws. */
export function fingerprintOf(sdp: string): string {
  const lines = sdp.split(/\r?\n/);
  const media = lines.filter((line) => line.startsWith("m="));
  if (media.length !== 1 || !media[0]?.startsWith("m=application ")) {
    throw new Error("expected exactly one data connection");
  }
  // Two different fingerprints would let an attacker show us one and connect with the other.
  const found = new Set(lines.filter((line) => /^a=fingerprint:/i.test(line)).map((line) => line.slice(14).trim()));
  const [only] = found;
  const match = /^sha-256 ((?:[0-9a-f]{2}:){31}[0-9a-f]{2})$/i.exec(only ?? "");
  if (found.size !== 1 || match?.[1] === undefined) throw new Error("expected exactly one SHA-256 fingerprint");
  return match[1].toUpperCase();
}

/** Proves knowledge of the secret and says which keys this browser saw. */
export async function makeProof(secret: string, sender: Role, seen: Fingerprints): Promise<string> {
  const mac = await crypto.subtle.sign("HMAC", await importSecret(secret), proofText(sender, seen));
  return toBase64Url(new Uint8Array(mac));
}

/** Reports whether the other browser saw the same keys and knows the secret. */
export async function checkProof(secret: string, sender: Role, seen: Fingerprints, proof: string): Promise<boolean> {
  // subtle.verify compares in constant time.
  return crypto.subtle.verify("HMAC", await importSecret(secret), fromBase64Url(proof), proofText(sender, seen));
}

/** The sender's role is included, so a proof cannot be sent back to its maker. */
function proofText(sender: Role, seen: Fingerprints): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(["droplink verify 1", sender, seen.creator, seen.joiner].join("\n"));
}

function importSecret(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", fromBase64Url(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
}

function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (letter) => letter.charCodeAt(0));
}
