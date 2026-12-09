<!-- Modified for the Krypton fork, October 2026: application identity and runtime namespace. -->
# Desktop icons

The shared editable source and export notes are in
[`packages/ui-tokens/assets`](../../../packages/ui-tokens/assets/README.md).

Mac packaging requires Xcode 26 or newer. Electron builder compiles `Krypton.icon`
into `Assets.car` for Tahoe and generates `icon.icns` for older macOS versions.
`icon-macos.png` is the matching development export with Dock margins.

`icon.png` and `icon.ico` are matching exports for Linux and Windows.
Refresh them with `node scripts/generate-brand-assets.mjs` from the repository root.
