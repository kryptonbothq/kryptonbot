// Added for the Krypton fork, November 2026: the system-browser half of the desktop app's Continue with
// Google / Apple. The app opens /desktop-sign-in?provider=&redirect_uri=&state=&challenge=; this page
// keeps those for this tab, sends the browser to the provider, and on return asks for a one-time code
// and hands it to the app's 127.0.0.1 listener. Nothing here signs the desktop app in by itself: the
// code is useless without the verifier only the app holds.
import { Button } from "@krypton/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useEffect, useRef, useState } from "react";
import { KryptonMark } from "../components/KryptonMark";
import { authClient } from "../lib/auth/auth";
import type { SocialProvider } from "../lib/krypton-social-sign-in";
import {
  DESKTOP_SIGN_IN_PATH,
  desktopRedirectValid,
  finishDesktopSignIn,
} from "../lib/krypton-social-sign-in";
import { authErrorText } from "../lib/query/user-error";

const STORAGE_KEY = "krypton.desktop-sign-in";
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

interface Attempt {
  provider: SocialProvider;
  redirectUri: string;
  state: string;
  challenge: string;
}

export function readDesktopAttempt(search: URLSearchParams): Attempt | null {
  const provider = search.get("provider");
  const redirectUri = search.get("redirect_uri");
  const state = search.get("state") ?? "";
  const challenge = search.get("challenge") ?? "";
  if (provider !== "google" && provider !== "apple") return null;
  if (!desktopRedirectValid(redirectUri) || !TOKEN.test(state) || !TOKEN.test(challenge))
    return null;
  return { provider, redirectUri, state, challenge };
}

function stored(): Attempt | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Record<string, string>;
    return readDesktopAttempt(
      new URLSearchParams({
        provider: value.provider ?? "",
        redirect_uri: value.redirectUri ?? "",
        state: value.state ?? "",
        challenge: value.challenge ?? "",
      }),
    );
  } catch {
    return null;
  }
}

export function KryptonDesktopSignInPage() {
  const { t } = useLingui();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const search = new URLSearchParams(window.location.search);
    const returned = search.get("stage") === "return";
    void (async () => {
      try {
        if (!returned) {
          const attempt = readDesktopAttempt(search);
          if (!attempt) throw new Error(t`This sign-in link is not valid. Start again in the app.`);
          window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(attempt));
          const result = await authClient.signIn.social({
            provider: attempt.provider,
            callbackURL: `${DESKTOP_SIGN_IN_PATH}?stage=return`,
            newUserCallbackURL: `${DESKTOP_SIGN_IN_PATH}?stage=return`,
            errorCallbackURL: `${DESKTOP_SIGN_IN_PATH}?stage=return`,
          });
          if (result.error) throw new Error(authErrorText(result.error, t`Could not continue`));
          return;
        }
        const attempt = stored();
        window.sessionStorage.removeItem(STORAGE_KEY);
        const code = search.get("error");
        if (code) {
          const message = authErrorText({ code }, t`Could not continue`);
          // Tell the app too, so it does not wait on a callback that never comes.
          if (attempt) {
            const target = new URL(attempt.redirectUri);
            target.searchParams.set("error", code.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 64));
            target.searchParams.set("state", attempt.state);
            void fetch(target.href, { mode: "no-cors" }).catch(() => undefined);
          }
          throw new Error(message);
        }
        if (!attempt) throw new Error(t`This sign-in link is not valid. Start again in the app.`);
        const target = await finishDesktopSignIn(attempt).catch(() => {
          throw new Error(t`Could not continue`);
        });
        setDone(true);
        window.location.replace(target);
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : t`Could not continue`);
      }
    })();
  }, [t]);

  return (
    <main className="flex min-h-full flex-col items-center justify-center gap-6 bg-background p-6 text-center">
      <KryptonMark className="size-14" active={!error && !done} />
      {error ? (
        <div className="flex max-w-sm flex-col gap-4">
          <p role="alert" className="text-destructive text-body">
            {error}
          </p>
          <Button variant="outline" onClick={() => window.close()}>
            <Trans>Close</Trans>
          </Button>
        </div>
      ) : done ? (
        <p className="text-muted-foreground text-body" aria-live="polite">
          <Trans>You are signed in. Return to the Krypton app.</Trans>
        </p>
      ) : (
        <p className="text-muted-foreground text-body" aria-live="polite">
          <Trans>Opening Krypton…</Trans>
        </p>
      )}
    </main>
  );
}
