// Krypton fork, October 2026: catalog logos are fetched on the server and handed to clients as
// small PNG data URLs, so no client contacts a vendor's repository and no vendor SVG reaches one.
import { faviconDataUrl } from "./web/favicon.js";
import { fetchSafeWebBytes } from "./web/web-ssrf.js";

/** Returns a `data:image/png` URL for a logo, or null to fall back to the site icon. */
export type PluginLogoResolver = (url: string) => Promise<string | null>;

const LOGO_MAX_BYTES = 256 * 1024;
/** Crisp on a 56 px tile at twice the pixel density. */
const LOGO_SIZE = 128;
const MAX_INPUT_PIXELS = 1024 * 1024;
const FETCH_TIMEOUT_MS = 8_000;
const ALLOWED_IMAGE_DATA = /^data:image\/(?:png|jpeg|gif|webp);base64,/i;

/**
 * An SVG without scripts, foreign HTML, event handlers, entity declarations or links to anything
 * outside itself, or null when it cannot be made so. It is rasterised afterwards, so this only
 * keeps the renderer from loading or expanding anything.
 */
export function sanitizeSvg(svg: string): string | null {
  if (!/<svg[\s>]/i.test(svg)) return null;
  const clean = svg
    .replace(/<!DOCTYPE[^[>]*(?:\[[\s\S]*?\])?\s*>/gi, "")
    .replace(/<\?(?!xml\s)[\s\S]*?\?>/gi, "")
    .replace(/<script\b[\s\S]*?(?:<\/script\s*>|\/>)/gi, "")
    .replace(/<foreignObject\b[\s\S]*?(?:<\/foreignObject\s*>|\/>)/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(
      /\s(?:xlink:)?href\s*=\s*("([^"]*)"|'([^']*)')/gi,
      (match, _quoted, double?: string, single?: string) => {
        const value = (double ?? single ?? "").trim();
        return value.startsWith("#") || ALLOWED_IMAGE_DATA.test(value) ? match : "";
      },
    )
    .replace(/url\(\s*(['"]?)(?!#)[^)]*\1\s*\)/gi, "none");
  return /<script|<foreignObject|<!ENTITY|<!DOCTYPE|\son[a-z]+\s*=/i.test(clean) ? null : clean;
}

/** Raster images and sanitised SVGs as a square PNG data URL; anything else is null. */
export async function pluginLogoDataUrl(bytes: Uint8Array): Promise<string | null> {
  if (bytes.byteLength > LOGO_MAX_BYTES) return null;
  const raster = await faviconDataUrl(bytes, LOGO_SIZE);
  if (raster) return raster;
  const svg = sanitizeSvg(new TextDecoder().decode(bytes));
  if (!svg) return null;
  const { default: sharp } = await import("sharp");
  try {
    const input = Buffer.from(svg);
    const { width = 0, height = 0 } = await sharp(input, {
      limitInputPixels: MAX_INPUT_PIXELS,
    }).metadata();
    if (width < 1 || height < 1) return null;
    // Rendered at the size it is shown, not drawn small and scaled up.
    const density = Math.min(2400, Math.max(1, (72 * LOGO_SIZE) / Math.max(width, height)));
    const png = await sharp(input, { density, limitInputPixels: MAX_INPUT_PIXELS })
      .resize(LOGO_SIZE, LOGO_SIZE, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer();
    return `data:image/png;base64,${png.toString("base64")}`;
  } catch {
    return null;
  }
}

/** The SSRF-checked fetch, capped at 256 KB; failures fall back to the site icon. */
export const resolvePluginLogo: PluginLogoResolver = async (url) => {
  try {
    const image = await fetchSafeWebBytes(url, {
      maxBytes: LOGO_MAX_BYTES,
      timeoutMs: FETCH_TIMEOUT_MS,
      headers: { accept: "image/png,image/svg+xml,image/*;q=0.8" },
    });
    return await pluginLogoDataUrl(image.body);
  } catch {
    return null;
  }
};
