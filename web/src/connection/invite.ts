const codeAlphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const secretPattern = /^[A-Za-z0-9_-]{22}$/;

/** What a link or QR code carries; a typed code has no secret. */
export interface Invite {
  code: string;
  secret: string | null;
}

/** Cleans up a typed code the same way the server does; null means it cannot be a code. */
export function normalizeCode(input: string): string | null {
  const code = input
    .replace(/[ -]/g, "")
    // Only ASCII letters, because some others turn into ASCII when uppercased.
    .replace(/[a-z]/g, (letter) => letter.toUpperCase())
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  const valid = code.length === 8 && [...code].every((letter) => codeAlphabet.includes(letter));
  return valid ? code : null;
}

/** Builds the link to share; everything after # stays in the browser and never reaches a server. */
export function inviteLink(pageUrl: string, code: string, secret: string): string {
  return `${pageUrl}#${code}.${secret}`;
}

/** Reads the part of a link after the #; a damaged secret spoils the invite rather than being ignored. */
export function parseInviteHash(hash: string): Invite | null {
  const [rawCode, secret, ...rest] = hash.replace(/^#/, "").split(".");
  const code = normalizeCode(rawCode ?? "");
  if (code === null || secret === undefined || rest.length > 0 || !secretPattern.test(secret)) return null;
  return { code, secret };
}

/** Reads what a person typed: a code, or a whole pasted link. */
export function parseTyped(input: string): Invite | null {
  const at = input.indexOf("#");
  if (at >= 0) return parseInviteHash(input.slice(at).trim());
  const code = normalizeCode(input);
  return code === null ? null : { code, secret: null };
}
