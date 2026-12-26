// Krypton fork, October 2026: the "new version" toast over a composer, for screenshots.
// The real update tracker runs on an old build id; the test stubs /build-id with a newer one.
// ?theme=dark and ?locale=he switch theme and language.
import { Toaster } from "@krypton/ui-web";
import { I18nProvider } from "@lingui/react";
import { createRoot } from "react-dom/client";
import { ClientUpdateToast } from "../../src/components/ClientUpdateToast";
import { applyUiDirection } from "../../src/lib/locale/apply-ui-direction";
import { bootstrapI18n, i18n } from "../../src/lib/locale/i18n";
import { createClientUpdates } from "../../src/lib/platform/client-update";
import { applyResolvedAppearance } from "../../src/lib/preferences/ui-appearance";
import "../../src/styles.css";

const params = new URLSearchParams(location.search);
applyResolvedAppearance(params.get("theme") === "dark" ? "dark" : "light");
const locale = params.get("locale") ?? "en";
applyUiDirection(locale);

const updates = createClientUpdates({
  build: "20261028090000",
  document,
  storage: null,
  listen: (type, listener) => {
    const target = type === "visibilitychange" ? document : window;
    target.addEventListener(type, listener);
    return () => target.removeEventListener(type, listener);
  },
  responses: () => () => {},
  servedBuild: async () => (await (await fetch("/build-id", { cache: "no-store" })).text()).trim(),
  reload: () => false,
  userReload: () => location.reload(),
  holdsUnsavedWork: () => params.has("attachments"),
  blocksRequiredReload: () => false,
  offerReload: () => {},
  hasUnsentDraft: () => true,
  now: () => Date.now(),
  random: Math.random,
  setInterval: (callback, ms) => window.setInterval(callback, ms),
  clearInterval: (handle) => window.clearInterval(handle as number),
});
updates.install();

void bootstrapI18n(locale as Parameters<typeof bootstrapI18n>[0]).then(() => {
  createRoot(document.getElementById("root")!).render(
    <I18nProvider i18n={i18n}>
      <main className="flex h-dvh flex-col justify-end p-6">
        <textarea
          aria-label="Message"
          className="h-24 w-full max-w-2xl self-center rounded-xl border border-border bg-card p-3"
          defaultValue="Half-written message that survives the reload"
        />
      </main>
      <ClientUpdateToast updates={updates} />
      <Toaster />
    </I18nProvider>,
  );
  window.dispatchEvent(new Event("focus"));
});
