// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
// Runs before first paint, as a file because the app's CSP blocks inline scripts.
(() => {
  const key = "krypton.uiAppearance";
  let preference = "system";
  try {
    const stored = localStorage.getItem(key);
    if (stored === "system" || stored === "light" || stored === "dark") preference = stored;
  } catch {}
  const systemLight =
    typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: light)").matches;
  const theme = preference === "system" ? (systemLight ? "light" : "dark") : preference;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "light" ? "#ffffff" : "#0a0a0a");
  // macOS draws regular text at 420 (see --font-weight-normal); iPads report a Mac platform too.
  const nav = typeof navigator === "object" ? navigator : undefined;
  if (nav && /^Mac/.test(nav.platform || "") && !(nav.maxTouchPoints > 1)) {
    document.documentElement.dataset.os = "mac";
  }
  // Krypton fork: the per-device text size (src/lib/ui-text-size.ts, TEXT_SIZE_SCALE in ui-tokens).
  const textScale = { small: 90, large: 112, larger: 125 };
  try {
    const size = localStorage.getItem("krypton.uiTextSize");
    if (size && Object.hasOwn(textScale, size)) {
      document.documentElement.style.fontSize = `${textScale[size]}%`;
      document.documentElement.dataset.textSize = size;
    }
  } catch {}
})();
