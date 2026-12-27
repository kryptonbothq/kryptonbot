import { disabledBuiltinToolSet } from "@krypton/contracts";
import { parseEnvFlag } from "@krypton/core";

/**
 * Krypton fork: the built-in tools a run may not use. browser_run stays off unless
 * KRYPTON_BROWSER_SCRIPTS is true: the purchase check sees only the page a script starts on, so a
 * script could reach a checkout and pay with a card saved at the shop, with no purchase card shown.
 */
export function disabledRunTools(
  names: readonly string[] | undefined,
  browserScripts = process.env.KRYPTON_BROWSER_SCRIPTS,
): Set<string> {
  const disabled = disabledBuiltinToolSet(names);
  if (!parseEnvFlag("KRYPTON_BROWSER_SCRIPTS", browserScripts, false)) disabled.add("browser_run");
  return disabled;
}
