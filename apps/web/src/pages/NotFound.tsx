// Modified for the Krypton fork, October 2026: the Krypton mark replaces upstream's round mascot on the 404 page.
import { Trans } from "@lingui/react/macro";
import { Link } from "react-router-dom";
import { KryptonMark } from "../components/KryptonMark";
import { WindowChrome } from "../components/WindowChrome";
import { desktopBridge, windowChromeKind } from "../lib/platform/desktop";

export function NotFoundPage() {
  const hasWindowChrome = windowChromeKind(desktopBridge()) !== "none";
  return (
    <div className="flex min-h-full flex-col bg-background" data-krypton-surface="not-found">
      {hasWindowChrome ? (
        <div className="app-drag flex gap-2 px-5 py-[18px]">
          <WindowChrome />
        </div>
      ) : null}
      <main className="flex flex-1 flex-col items-center justify-center gap-8 px-5 pb-[90px] text-center">
        <KryptonMark className="size-20 sm:size-24" />
        <div className="flex flex-col items-center gap-3">
          <p className="text-body-lg tracking-[0.2em] text-muted-foreground">404</p>
          {/* off-scale: 404 hero display title */}
          <h1 className="text-[40px] leading-tight tracking-[-0.03em] text-foreground sm:text-[52px]">
            <Trans>Page not found</Trans>
          </h1>
        </div>
        <Link
          to="/"
          className="app-no-drag rounded-full bg-accent px-[30px] py-[13px] text-heading3 text-foreground transition hover:scale-[1.04]"
        >
          <Trans>Go home</Trans>
        </Link>
      </main>
    </div>
  );
}
