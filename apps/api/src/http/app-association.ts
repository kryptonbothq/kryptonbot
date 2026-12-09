// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
// Modified for the Krypton fork, November 2026: the same files verify the mobile sign-in return.
import { KRYPTON_APP_RETURN_PATH } from "@krypton/contracts";
import type { Hono } from "hono";

/** Package of the Krypton Android app (apps/mobile/app.json). */
const ANDROID_PACKAGE = "bot.krypton.app";

/**
 * Which native apps can use this server's passkeys: only those the domain vouches for
 * below. Without the association file the OS refuses every ceremony, so apps hide passkeys.
 */
export function nativePasskeys(
  env: { passkeyAppleAppIds: string[]; passkeyAndroidCertFingerprints: string[] },
  passkeyRpId: string | null,
): { ios: boolean; android: boolean } {
  return {
    ios: Boolean(passkeyRpId) && env.passkeyAppleAppIds.length > 0,
    android: Boolean(passkeyRpId) && env.passkeyAndroidCertFingerprints.length > 0,
  };
}

/**
 * Each association file exists only when the deployment names its apps. Besides passkeys they
 * vouch for the app on exactly one path, the HTTPS return of a mobile sign-in (iOS Universal Link,
 * Android App Link), so no other link on this domain ever opens the app. Only apps that also carry
 * the applinks entitlement for this domain use it.
 */
export function mountAppAssociation(
  app: Hono,
  env: { passkeyAppleAppIds: string[]; passkeyAndroidCertFingerprints: string[] },
) {
  app.get("/.well-known/apple-app-site-association", (c) => {
    if (!env.passkeyAppleAppIds.length) return c.notFound();
    return c.json({
      applinks: {
        details: [
          {
            appIDs: env.passkeyAppleAppIds,
            components: [{ "/": KRYPTON_APP_RETURN_PATH, comment: "Mobile sign-in return" }],
          },
        ],
      },
      webcredentials: { apps: env.passkeyAppleAppIds },
    });
  });
  app.get("/.well-known/assetlinks.json", (c) => {
    if (!env.passkeyAndroidCertFingerprints.length) return c.notFound();
    return c.json([
      {
        relation: [
          "delegate_permission/common.get_login_creds",
          "delegate_permission/common.handle_all_urls",
        ],
        target: {
          namespace: "android_app",
          package_name: ANDROID_PACKAGE,
          sha256_cert_fingerprints: env.passkeyAndroidCertFingerprints,
        },
      },
    ]);
  });
}
