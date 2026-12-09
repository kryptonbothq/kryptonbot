import { DATA_TRANSFER_LIMITS } from "@krypton/contracts";

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this rejects.
const CONTROL = /[\u0000-\u001f\u007f]/;

/**
 * A safe relative archive path, or null when the entry must be refused: absolute paths, drive
 * letters, backslashes, `..`, control characters, Windows reserved names, and anything past the
 * length and depth caps. Archives are untrusted input whoever made them (§9.4).
 */
export function normalizeArchivePath(raw: string): string | null {
  if (!raw || raw.length > DATA_TRANSFER_LIMITS.pathChars) return null;
  if (CONTROL.test(raw) || raw.includes("\\") || raw.startsWith("/")) return null;
  if (/^[A-Za-z]:/.test(raw) || raw.startsWith("~")) return null;
  const nfc = raw.normalize("NFC");
  const segments = nfc.split("/");
  if (segments.length > DATA_TRANSFER_LIMITS.pathSegments) return null;
  for (const segment of segments) {
    if (segment === "" || segment === "." || segment === "..") return null;
    if (WINDOWS_RESERVED.test(segment) || /[. ]$/.test(segment)) return null;
    if (/[<>:"|?*]/.test(segment)) return null;
  }
  return nfc;
}

/** The key two paths collide on, so `A.md` and `a.md` cannot both land on a case-folding disk. */
export function archivePathKey(path: string): string {
  return path.normalize("NFC").toLowerCase();
}
