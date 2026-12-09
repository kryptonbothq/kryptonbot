// Krypton fork, October 2026: the real TradingView chart in chat (show_chart, source
// tradingview). TradingView's free Advanced Chart embed in a sandboxed iframe, so no third-party
// script runs in our origin. The URL is built from the validated card fields only.
import type { KryptonTradingViewChartBlock } from "@krypton/contracts";
import { KRYPTON_TV_ATTRIBUTION, KRYPTON_TV_HOME_URL, kryptonTvEmbedUrl } from "@krypton/contracts";
import { Trans, useLingui } from "@lingui/react/macro";
import { ShieldAlert } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useDocumentTheme, useOnScreen } from "./krypton-chart-hooks";

// The widget keeps its settings in its own origin's storage and opens links in new tabs.
const IFRAME_SANDBOX =
  "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox";

// onLoad also fires for an error page, so a timeout covers the chart that never paints. It runs
// only while the card is on screen: a lazy iframe below the fold has not started loading yet.
const LOAD_TIMEOUT_MS = 15_000;

export function KryptonTradingViewChartCard({ block }: { block: KryptonTradingViewChartBlock }) {
  const { t, i18n } = useLingui();
  const theme = useDocumentTheme();
  const card = useRef<HTMLElement>(null);
  const onScreen = useOnScreen(card);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const src = useMemo(
    () =>
      kryptonTvEmbedUrl(block, {
        theme,
        locale: i18n.locale,
        pageHost: window.location.host,
      }),
    [block, theme, i18n.locale],
  );

  useEffect(() => {
    setLoaded(false);
    setFailed(false);
  }, [src, attempt]);

  useEffect(() => {
    if (!onScreen || loaded) return;
    const timer = setTimeout(() => setFailed(true), LOAD_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [src, attempt, onScreen, loaded]);

  return (
    <section
      ref={card}
      aria-label={block.title}
      className="w-[720px] max-w-full rounded-[20px] bg-muted p-4"
    >
      <header className="min-w-0">
        <h3 className="truncate text-body font-medium text-foreground">{block.title}</h3>
        <p className="text-label text-muted-foreground">TradingView · {block.symbol}</p>
      </header>
      <div className="relative mt-2 h-80 sm:h-[420px]">
        <iframe
          title={t`TradingView chart: ${block.title}`}
          key={attempt}
          src={src}
          sandbox={IFRAME_SANDBOX}
          referrerPolicy="strict-origin-when-cross-origin"
          loading="lazy"
          onLoad={() => setLoaded(true)}
          className="block h-full w-full rounded-xl border-0"
        />
        {failed && !loaded ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-xl bg-muted text-label text-muted-foreground">
            <p>{t`Could not load the chart.`}</p>
            <a
              href={`https://www.tradingview.com/symbols/${encodeURIComponent(block.symbol.replace(":", "-"))}/`}
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-2"
            >
              TradingView
            </a>
            <button
              type="button"
              onClick={() => setAttempt((count) => count + 1)}
              className="rounded-md px-2 py-1 font-medium text-foreground underline underline-offset-2 hover:bg-foreground/5 focus-visible:outline-2"
            >
              {t`Try again`}
            </button>
          </div>
        ) : !loaded ? (
          <div role="status" aria-label={t`Loading chart…`} className="absolute inset-0 bg-muted">
            <div className="h-full animate-pulse rounded-xl bg-foreground/5" />
          </div>
        ) : null}
      </div>
      <p className="mt-2 text-caption text-muted-foreground">
        <a
          href={KRYPTON_TV_HOME_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="underline-offset-2 hover:underline focus-visible:underline"
        >
          {KRYPTON_TV_ATTRIBUTION}
        </a>
      </p>
      <p
        className="mt-1 flex items-start gap-1.5 text-caption leading-snug text-muted-foreground"
        data-testid="not-financial-advice"
      >
        <ShieldAlert size={13} className="mt-px shrink-0" aria-hidden="true" />
        <Trans>
          Not financial advice. Trading is at your own risk and you can lose all funds you trade.
        </Trans>
      </p>
    </section>
  );
}
