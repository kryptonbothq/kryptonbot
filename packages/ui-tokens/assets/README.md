<!-- Modified for the Krypton fork, October 2026: application identity and runtime namespace. -->
# App icon source

`Krypton.icon` is the shared editable source for macOS and iOS. Open it in Apple's
Icon Composer with Xcode 26 or newer. The Krypton mark (a kryptonite diamond with two eyes, from krypton.bot) is centered
on the shared dark background. `krypton-mark.svg` is the vector master.

Run `node scripts/generate-brand-assets.mjs` from the repository root after a
frozen dependency install to refresh the platform PNG, ICO and SVG exports.
The exporter uses the existing Sharp dependency without adding packages. It writes the
web and marketing favicons and install icons, the Windows/Linux/macOS icons, and every
mobile icon, splash and notification asset.

macOS packaging compiles the source into a Tahoe asset catalog and generates the
legacy ICNS fallback. Expo copies the same source into the iOS project.

The platform exports are:

- `apps/desktop/assets/icon-macos.png`: Icon Composer's default appearance,
  1024-pixel macOS pre-Tahoe export, including Dock margins for development launches.
- `apps/mobile/assets/icon.png`: opaque 1024-pixel square for the generic/legacy icon,
  with no rounded mask or Dock margins.
- `apps/mobile/assets/adaptive-icon.png`: transparent 1024-pixel Android foreground;
  the mark is centered inside the launcher's safe area.
- `apps/mobile/assets/icon-background.png`: opaque Android background using the
  shared dark background token.
- `apps/mobile/assets/monochrome-icon.png`: matching Android alpha silhouette with
  transparent eyes for themed launchers.

Refresh platform exports after changing the source. Android supplies its own mask;
never bake Mac corners, a rim, or an outer shadow into adaptive layers.


After exporting, run `pnpm exec tsx apps/www/src/marketing/scripts/render-og.mjs` to refresh the
marketing page social cards; set `CHROME_PATH` to a headless Chrome executable when
it is not available at the script's default location.

## Alternate app icons

Krypton ships one app icon: `APP_ICONS` (`packages/contracts/src/clients/app-icons.ts`) is
`["default"]`, so the settings pickers stay hidden. `pnpm --filter @krypton/ui-tokens export:app-icons`
rebuilds the default exports from the primary icon above. An `app-icons/` folder of 512-pixel opaque
squares, named by their `APP_ICONS` id, would add alternates.

## Animated vector avatars

The animated Krypton avatar uses SVG paths and gradients in the shared
`logo-avatar-art.ts` definition. Its contour is sampled from this canonical
source's alpha silhouette. The hands and lighting are simplified vector shapes;
the original photographic skin grain is intentionally not reproduced. No raster
body is embedded or loaded by the vector renderer. The canonical icon and its
platform exports remain unchanged.
