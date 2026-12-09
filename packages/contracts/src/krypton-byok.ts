// Krypton fork module, October 2026: upstream's own-key (BYOK) monthly fee is opt-in.
type Env = Readonly<Record<string, string | undefined>>;

function runtimeEnv(): Env | undefined {
  // Browser bundles have no process; the fee only matters on the server, which reads it there.
  return (globalThis as { process?: { env?: Env } }).process?.env;
}

/**
 * Owner ruling: AI on your own key is unlimited on every Krypton plan, so upstream's own-key fee
 * (and with it the free-period countdown, the paywall and the upgrade prompt) stays off unless a
 * deployment sets KRYPTON_BYOK_FEE_ENABLED=true. `null` is upstream's own "free" value.
 */
export function kryptonByokFeeCents(
  upstreamCents: number | null,
  env: Env | undefined = runtimeEnv(),
): number | null {
  return env?.KRYPTON_BYOK_FEE_ENABLED === "true" ? upstreamCents : null;
}
