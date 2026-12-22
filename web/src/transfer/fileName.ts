const MAX_NAME = 100;
const MAX_EXTENSION = 20;

/** Control, direction-changing and other characters that take part in a name without being seen. */
const invisible = /[\p{C}\p{Default_Ignorable_Code_Point}\u2800]/gu;
const reservedOnWindows = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$) *(\.|$)/i;

/** Turns a name from the other device into one that is safe to show and to save. */
export function cleanName(raw: string): string {
  let name = raw
    .replace(/[\t-\r\p{Z}]+/gu, " ")
    .replace(invisible, "")
    .normalize("NFC")
    .replace(/[/\\:*?"<>|]/g, "_")
    .replace(/ {2,}/g, " ");
  name = trimEnds(name);
  if (reservedOnWindows.test(name)) name = `_${name}`;
  return trimEnds(shorten(name)) || "file";
}

/** Finds the real last extension of a cleaned name, or "" when there is none. */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot < 1 ? "" : name.slice(dot + 1).toLowerCase();
}

function trimEnds(name: string): string {
  return name.replace(/^[. ]+|[. ]+$/g, "");
}

/** Cuts the middle of a long name, so the real extension stays visible. */
function shorten(name: string): string {
  const letters = Array.from(name);
  if (letters.length <= MAX_NAME) return name;
  const dot = letters.lastIndexOf(".");
  const ending = dot > 0 && letters.length - dot <= MAX_EXTENSION ? letters.slice(dot) : [];
  return [...letters.slice(0, MAX_NAME - ending.length), ...ending].join("");
}
