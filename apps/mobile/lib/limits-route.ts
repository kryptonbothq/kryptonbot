import type { ChatLimits } from "@krypton/core";

/** Limits open Models, Providers with the serving row highlighted. */
export function limitsRoute(
  limits: ChatLimits | undefined,
  credentialId: string | null | undefined,
) {
  const focus = limits?.kind === "subscription" ? limits.credentialId : credentialId;
  return focus ? ({ pathname: "/models", params: { focus } } as const) : ("/models" as const);
}
