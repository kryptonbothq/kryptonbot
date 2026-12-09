// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
// Krypton fork asset exporter, October 2026: renders every platform icon from the Krypton mark
// (packages/ui-tokens/assets/krypton-mark.svg). Uses the existing Sharp dependency.

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const sharpDir = readdirSync("node_modules/.pnpm").find((name) => name.startsWith("sharp@"));
const sharp = require(`${process.cwd()}/node_modules/.pnpm/${sharpDir}/node_modules/sharp`);
const PLATE = "#0B0C0E";
const source = readFileSync("packages/ui-tokens/assets/krypton-mark.svg", "utf8");
// Same mark with every fill white and the eyes cut out: Android themed and notification icons.
const silhouette = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40">
  <mask id="eyes"><path d="M20 1 39 20 20 39 1 20Z" fill="#fff"/>
    <rect x="12.5" y="17" width="4" height="6" rx="1" fill="#000"/>
    <rect x="23.5" y="17" width="4" height="6" rx="1" fill="#000"/></mask>
  <rect width="40" height="40" fill="#fff" mask="url(#eyes)"/>
</svg>`;

const mark = (svg, size) =>
  sharp(Buffer.from(svg), { density: 2400 }).resize(size, size).png().toBuffer();

/** The mark centered on a transparent canvas, taking `scale` of the side. */
async function padded(svg, size, scale) {
  const inner = Math.round(size * scale);
  const offset = Math.round((size - inner) / 2);
  return sharp({ create: { width: size, height: size, channels: 4, background: "#0000" } })
    .composite([{ input: await mark(svg, inner), top: offset, left: offset }])
    .png()
    .toBuffer();
}

/** The mark on the dark plate; `radius` 0 keeps the square for systems that apply their own mask. */
async function plated(size, { scale = 0.66, radius = 0, margin = 0 } = {}) {
  const plate = size - margin * 2;
  const shape = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect x="${margin}" y="${margin}" width="${plate}" height="${plate}" rx="${radius}" fill="${PLATE}"/></svg>`,
  );
  const inner = Math.round(plate * scale);
  const offset = Math.round((size - inner) / 2);
  return sharp(shape)
    .composite([{ input: await mark(source, inner), top: offset, left: offset }])
    .png()
    .toBuffer();
}

// PNG frames in ICO are supported by modern Windows and browser favicon loaders.
async function ico(file, sizes, render) {
  const frames = await Promise.all(sizes.map(render));
  const header = Buffer.alloc(6 + frames.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(frames.length, 4);
  let offset = header.length;
  frames.forEach((frame, index) => {
    const entry = 6 + index * 16;
    header[entry] = header[entry + 1] = sizes[index] >= 256 ? 0 : sizes[index];
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(frame.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += frame.length;
  });
  writeFileSync(file, Buffer.concat([header, ...frames]));
}

const write = async (file, buffer) => writeFileSync(file, await buffer);

for (const app of ["web", "www"]) {
  const root = `apps/${app}/public`;
  writeFileSync(`${root}/favicon.svg`, source);
  // Browser tabs show the bare diamond; install and touch icons sit on the dark plate.
  await write(`${root}/favicon-16x16.png`, padded(source, 16, 1));
  await write(`${root}/favicon-32x32.png`, padded(source, 32, 1));
  await write(`${root}/favicon.png`, padded(source, 128, 0.94));
  await write(`${root}/apple-touch-icon.png`, plated(180));
  await write(`${root}/icon-192.png`, plated(192));
  await write(`${root}/icon-512.png`, plated(512));
  await ico(`${root}/favicon.ico`, [16, 32, 48], (size) => padded(source, size, 1));
}
writeFileSync("apps/www/public/brand/krypton-mark.svg", source);
await write("apps/www/public/brand/krypton-mark.png", padded(source, 256, 0.94));

await write("apps/desktop/assets/icon.png", plated(1024, { radius: 224 }));
// macOS pre-Tahoe: plate inset by the Dock margin.
await write("apps/desktop/assets/icon-macos.png", plated(1024, { radius: 185, margin: 100 }));
await ico("apps/desktop/assets/icon.ico", [16, 32, 48, 64, 128, 256], (size) =>
  plated(size, { radius: Math.round(size * 0.22) }),
);

await write("apps/mobile/assets/icon.png", plated(1024));
await write("apps/mobile/assets/favicon.png", plated(128, { radius: 28 }));
// Android adaptive foreground: keep the mark inside the launcher's safe circle.
await write("apps/mobile/assets/adaptive-icon.png", padded(source, 1024, 0.5));
await write("apps/mobile/assets/monochrome-icon.png", padded(silhouette, 1024, 0.5));
await write("apps/mobile/assets/notification-icon.png", padded(silhouette, 96, 0.84));
await write("apps/mobile/assets/splash-icon.png", padded(source, 1024, 0.5));
await sharp({ create: { width: 1024, height: 1024, channels: 4, background: PLATE } })
  .png()
  .toFile("apps/mobile/assets/icon-background.png");
await write(
  "packages/ui-tokens/assets/Krypton.icon/Assets/krypton-mark.png",
  padded(source, 1024, 0.66),
);
console.log("Exported the Krypton mark to web, www, desktop and mobile assets.");
