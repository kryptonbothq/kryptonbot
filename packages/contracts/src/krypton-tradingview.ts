// Krypton fork, October 2026: the real TradingView chart card (TradingView's free Advanced Chart
// embed, an iframe on tradingview-widget.com). show_chart source "tradingview" publishes it; the
// card carries only validated fields and every client builds the same embed URL from them.
import * as z from "zod";

/** EXCHANGE:TICKER as TradingView writes it: NASDAQ:AAPL, FX:EURUSD, BITSTAMP:BTCUSD, CME_MINI:ES1!. */
export const KRYPTON_TV_SYMBOL = /^[A-Z0-9_]{1,20}:[A-Z0-9._!-]{1,40}$/;

/** TradingView interval values: minutes as digits, then D and W. */
export const KRYPTON_TV_INTERVALS = ["1", "5", "15", "60", "240", "D", "W"] as const;
export type KryptonTvInterval = (typeof KRYPTON_TV_INTERVALS)[number];

/** Chart style name to the widget's numeric style. */
export const KRYPTON_TV_STYLES = {
  bars: "0",
  candles: "1",
  line: "2",
  area: "3",
  "heikin-ashi": "8",
} as const;
export type KryptonTvStyle = keyof typeof KRYPTON_TV_STYLES;

/** Indicators the model may ask for, mapped to TradingView study ids. Nothing else reaches the URL. */
export const KRYPTON_TV_STUDIES = {
  rsi: "RSI@tv-basicstudies",
  macd: "MACD@tv-basicstudies",
  ema: "MAExp@tv-basicstudies",
  sma: "MASimple@tv-basicstudies",
  bollinger: "BB@tv-basicstudies",
  volume: "Volume@tv-basicstudies",
  stochastic: "Stochastic@tv-basicstudies",
  vwap: "VWAP@tv-basicstudies",
  ichimoku: "IchimokuCloud@tv-basicstudies",
  atr: "ATR@tv-basicstudies",
} as const;
export type KryptonTvStudy = keyof typeof KRYPTON_TV_STUDIES;
export const KRYPTON_TV_MAX_STUDIES = 4;

export const KryptonTradingViewChartBlock = z.object({
  kind: z.literal("tradingview_chart"),
  symbol: z.string().regex(KRYPTON_TV_SYMBOL),
  interval: z.enum(KRYPTON_TV_INTERVALS),
  style: z.enum(Object.keys(KRYPTON_TV_STYLES) as [KryptonTvStyle, ...KryptonTvStyle[]]).optional(),
  studies: z
    .array(z.enum(Object.keys(KRYPTON_TV_STUDIES) as [KryptonTvStudy, ...KryptonTvStudy[]]))
    .max(KRYPTON_TV_MAX_STUDIES)
    .optional(),
  /** Shown above the chart, e.g. "Apple (NASDAQ:AAPL)". */
  title: z.string().max(200),
});
export type KryptonTradingViewChartBlock = z.infer<typeof KryptonTradingViewChartBlock>;

export const KRYPTON_TV_EMBED_ORIGIN = "https://www.tradingview-widget.com";
export const KRYPTON_TV_HOME_URL = "https://www.tradingview.com/";

/** App locale to TradingView's locale code; anything else falls back to English. */
const KRYPTON_TV_LOCALES: Record<string, string> = {
  de: "de_DE",
  ko: "kr",
  tr: "tr",
  hi: "in",
  "pt-br": "br",
  "zh-cn": "zh_CN",
  "zh-tw": "zh_TW",
  es: "es",
  ru: "ru",
  fr: "fr",
  he: "he_IL",
  nl: "nl_NL",
  ja: "ja",
};

export function kryptonTvLocale(appLocale: string | undefined): string {
  return KRYPTON_TV_LOCALES[(appLocale ?? "").toLowerCase()] ?? "en";
}

export interface KryptonTvEmbedOptions {
  theme: "light" | "dark";
  /** The app's UI locale (en, de, pt-BR ...). */
  locale?: string;
  /** Host of the page showing the widget, as TradingView's own embed script reports it. */
  pageHost?: string;
}

/**
 * The iframe src: the same shape TradingView's embed script builds, which is
 * `/embed-widget/advanced-chart/?locale=..#<encodeURIComponent(JSON config)>`.
 * Built from validated card fields only.
 */
export function kryptonTvEmbedUrl(
  block: Pick<KryptonTradingViewChartBlock, "symbol" | "interval" | "style" | "studies">,
  options: KryptonTvEmbedOptions,
): string {
  const config: Record<string, unknown> = {
    autosize: true,
    symbol: block.symbol,
    interval: block.interval,
    timezone: "Etc/UTC",
    theme: options.theme,
    style: KRYPTON_TV_STYLES[block.style ?? "candles"],
    locale: kryptonTvLocale(options.locale),
    allow_symbol_change: true,
    hide_side_toolbar: false,
    save_image: false,
    studies: (block.studies ?? []).map((name) => KRYPTON_TV_STUDIES[name]),
    support_host: KRYPTON_TV_HOME_URL.slice(0, -1),
    width: "100%",
    height: "100%",
  };
  if (options.pageHost) config["page-uri"] = options.pageHost;
  const query = new URLSearchParams({ locale: kryptonTvLocale(options.locale) });
  return `${KRYPTON_TV_EMBED_ORIGIN}/embed-widget/advanced-chart/?${query}#${encodeURIComponent(JSON.stringify(config))}`;
}

export const KRYPTON_TV_ATTRIBUTION = "Charts by TradingView";
