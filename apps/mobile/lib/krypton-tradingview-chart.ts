// Krypton fork, October 2026: navigation rules for the TradingView chart WebView.
import { KRYPTON_TV_EMBED_ORIGIN } from "@krypton/contracts";

export const TV_CHART_HEIGHT = 320;

const TV_HOST = /^https:\/\/([a-z0-9-]+\.)*(tradingview-widget\.com|tradingview\.com)(?=[/:?#]|$)/i;

/**
 * "allow" stays in the card; "external" opens in the system browser; "block" goes nowhere.
 * The WebView uses originWhitelist ["*"], so this is the only gate on every navigation.
 */
export function tradingViewNavigation(
  url: string,
  isTopFrame: boolean,
): "allow" | "external" | "block" {
  if (url === "about:blank" || url.startsWith(`${KRYPTON_TV_EMBED_ORIGIN}/`)) return "allow";
  // Frames the widget loads inside itself stay on TradingView over https; nothing else loads.
  if (!isTopFrame) return TV_HOST.test(url) ? "allow" : "block";
  return /^https:\/\//i.test(url) ? "external" : "block";
}
