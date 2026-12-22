import { describe, expect, it } from "vitest";
import { cleanName, extensionOf } from "./fileName";
import { fileType } from "./fileType";

describe("cleanName", () => {
  it.each([
    ["an ordinary name", "Résumé 2026.pdf", "Résumé 2026.pdf"],
    ["other scripts", "写真 فایل.jpg", "写真 فایل.jpg"],
    ["reversed text that hides .exe", "photo\u202Egpj.exe", "photogpj.exe"],
    ["isolates and zero-width characters", "a\u2066b\u200B\u2069\uFEFFc.txt", "abc.txt"],
    ["blank-looking letters", "a.pdf\u2800\u3164\u115F.exe", "a.pdf.exe"],
    ["spaces that push the ending away", "photo.jpg" + "\u00A0 ".repeat(60) + ".exe", "photo.jpg .exe"],
    ["line breaks and control characters", "a\r\nb\u0000\u0007.txt", "a b.txt"],
    ["folders", "../../etc/passwd", "_.._etc_passwd"],
    ["Windows folders and streams", "C:\\x\\a.txt:evil.exe", "C__x_a.txt_evil.exe"],
    ["trailing dots and spaces", "a.exe. . ", "a.exe"],
    ["hidden files", ".bashrc", "bashrc"],
    ["reserved names", "NUL.txt", "_NUL.txt"],
    ["reserved names with a space", "con .txt", "_con .txt"],
    ["nothing left", " ..\u202E ", "file"],
    ["half a character", "a\uD800.txt", "a.txt"],
  ])("handles %s", (_, raw, clean) => {
    expect(cleanName(raw)).toBe(clean);
    expect(cleanName(clean)).toBe(clean);
  });

  it("keeps the real extension of a long name", () => {
    const clean = cleanName("photo.jpg" + "a".repeat(230) + ".exe");
    expect(clean).toHaveLength(100);
    expect(extensionOf(clean)).toBe("exe");
  });

  it("does not create a known extension by cutting", () => {
    const clean = cleanName("a".repeat(96) + ".exe" + "z".repeat(100));
    // The saved name and the warning must agree, whatever the cut produces.
    expect(extensionOf(clean)).toBe("exe");
    expect(fileType(extensionOf(clean)).warning).not.toBeNull();
  });
});

describe("fileType", () => {
  it.each(["exe", "bat", "html", "svg", "docm", "doc", "zip", "iso", "lnk", "mobileconfig", "apk", "", "qqq", "constructor"])(
    "warns about %j",
    (extension) => expect(fileType(extension).warning).not.toBeNull(),
  );
  it.each(["jpg", "mp4", "pdf", "docx", "txt"])("does not warn about %j", (extension) =>
    expect(fileType(extension).warning).toBeNull(),
  );
  it("looks only at the last extension, in any case", () => {
    expect(extensionOf("photo.jpg.EXE")).toBe("exe");
    expect(extensionOf("README")).toBe("");
  });
});
