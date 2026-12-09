import {
  MOBILE_MCP_OAUTH_CALLBACK_URL,
  MOBILE_MEETING_CALENDAR_CALLBACK_URL,
} from "@krypton/contracts";
import { receiveIncomingShare } from "../lib/composer/incoming-share";
import {
  closeSettingsSheet,
  isSettingsLink,
  linkScreen,
  stripSettingsReturn,
} from "../lib/settings/settings-sheet";

const browserCallbacks = new Set(
  [MOBILE_MCP_OAUTH_CALLBACK_URL, MOBILE_MEETING_CALENDAR_CALLBACK_URL].map(linkScreen),
);
import { isIntegrationReturnLink } from "../lib/integration-return";

/** A link to a screen outside settings closes the settings sheet first, so the screen opens on
 * the root stack instead of over the sheet. Settings links open inside the sheet. Something
 * shared from another app (expo-sharing opens `krypton://expo-sharing`) opens the share target screen.
 * Krypton fork hook: an integration sign-in's return (krypton://integrations?code…, Android hands
 * it to the router too) belongs to the open auth session only, so it never navigates and its code
 * never sits in router state. After a cold start the sign-in is gone: Integrations opens plain, to
 * start again. */
export function redirectSystemPath({
  path,
  initial,
}: {
  path: string;
  initial: boolean;
}): string | null {
  if (isIntegrationReturnLink(path)) return initial ? "/integrations" : null;
  const screen = linkScreen(path);
  const isShare = screen === "expo-sharing";
  receiveIncomingShare(isShare, initial);
  // The in-app browser already handed this to the sign-in that opened it; stay put.
  if (browserCallbacks.has(screen)) return "";
  if (!isSettingsLink(path)) closeSettingsSheet();
  return isShare ? "/share" : stripSettingsReturn(path);
}
