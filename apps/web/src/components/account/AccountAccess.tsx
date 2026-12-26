// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
// Modified for the Krypton fork, November 2026: the SSO return helpers are shared with the Google / Apple sign-in methods.
// Modified for the Krypton fork, November 2026: with email delivery, deletion moves to the danger zone
// (KryptonDeleteAccount.tsx); this password / SSO form stays for servers that cannot send mail.

import type { AccountSecurity, SignInProvider } from "@krypton/contracts";
import { identityConfirmationProviders } from "@krypton/contracts";
import { Button, Field, FieldLabel, Input } from "@krypton/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { Trash2, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { fetchAccountSecurity, requestAccountDeletionCode } from "../../lib/auth/account-security";
import { authClient } from "../../lib/auth/auth";
import { forgetSignedIn } from "../../lib/auth/returning-user";
import { holdSsoAutoStart } from "../../lib/auth/sso-auto-start";
import { runSessionSsoFlow } from "../../lib/auth/sso-flow";
import { clearComposerDrafts } from "../../lib/composer/composer-draft";
import { useSave } from "../../lib/query/query";
import { authErrorText } from "../../lib/query/user-error";
import { AccountStoreCancelNotice } from "../billing/StoreCancelNotice";
import { Notice } from "../Notice";
import { SettingsRow } from "../settings/SettingsRows";

export function AccountAccess({
  onSecurity,
}: {
  onSecurity?: (security: AccountSecurity) => void;
}) {
  const { t } = useLingui();
  const [security, setSecurity] = useState<AccountSecurity | null>(null);
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const step = useSave({ save: (run: () => Promise<unknown>) => run() });
  const pending = step.pending;
  const [error, setError] = useState<string | null>(() => {
    const code = redirectError("delete");
    return code ? authErrorText({ code }, t`Could not continue`) : null;
  });
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let active = true;
    void fetchAccountSecurity()
      .then((value) => {
        if (active) {
          setSecurity(value);
          setLoaded(true);
          onSecurity?.(value);
        }
      })
      .catch(() => {
        if (active) {
          setLoaded(true);
          setError(t`Could not continue`);
        }
      });
    return () => {
      active = false;
    };
  }, [attempt, onSecurity]);
  function action(run: () => Promise<unknown>) {
    setError(null);
    step.run(run);
  }
  // Signing in again leaves the page, so it never holds the controls.
  async function reauthenticate(run: () => Promise<unknown>) {
    setError(null);
    step.reset();
    try {
      await run();
    } catch (error) {
      setError(error instanceof Error ? error.message : t`Could not continue`);
    }
  }
  const shownError = step.error?.message ?? error;
  // Wait for the options so the row does not flash before the danger zone takes over.
  if (!loaded) return null;
  if (security?.emailDeletion)
    return shownError ? (
      <p role="alert" className="text-body-sm text-destructive">
        {shownError}
      </p>
    ) : null;
  return (
    <SettingsRow
      label={<Trans>Delete account</Trans>}
      control={
        <Button
          variant="destructive-secondary"
          size="sm"
          data-testid="delete-account"
          onClick={() => setOpen((value) => !value)}
        >
          <Trash2 data-icon="inline-start" />
          <Trans>Delete</Trans>
        </Button>
      }
    >
      {open ? (
        <div className="mt-3 space-y-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3">
          <div className="flex gap-2.5 text-body">
            <TriangleAlert
              aria-hidden
              className="mt-0.5 size-4 shrink-0 text-destructive"
              strokeWidth={1.75}
            />
            <p>
              <Trans>This permanently deletes your account and data.</Trans>
            </p>
          </div>
          <AccountStoreCancelNotice />
          {!security ? (
            <Button variant="outline" onClick={() => setAttempt((value) => value + 1)}>
              <Trans>Retry</Trans>
            </Button>
          ) : security.hasPassword ? (
            <Field>
              <FieldLabel htmlFor="delete-password">
                <Trans>Current password</Trans>
              </FieldLabel>
              <Input
                id="delete-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </Field>
          ) : (
            <>
              {identityConfirmationProviders(security).map((provider) => (
                <Button
                  key={provider.id}
                  variant="outline"
                  disabled={pending}
                  onClick={() =>
                    void reauthenticate(async () => {
                      const returnTo = ssoReturnURL(false);
                      const result = await runSessionSsoFlow(
                        (disableRedirect, callbackURL) =>
                          authClient.signIn.social({
                            disableRedirect,
                            provider: provider.id,
                            additionalData: { reauthenticate: true },
                            callbackURL: callbackURL(returnTo),
                            errorCallbackURL: callbackURL(returnTo),
                          }),
                        [returnTo],
                      );
                      if (result.error)
                        throw new Error(authErrorText(result.error, t`Could not continue`));
                    })
                  }
                >
                  <Trans>Sign in again</Trans>
                </Button>
              ))}
              {security.emailDeletion ? (
                <Button
                  variant="outline"
                  disabled={pending}
                  onClick={() =>
                    action(async () => {
                      await requestAccountDeletionCode();
                      setSent(true);
                    })
                  }
                >
                  <Trans>Send deletion code</Trans>
                </Button>
              ) : null}
              {sent ? (
                <Field>
                  <FieldLabel htmlFor="deletion-code">
                    <Trans>Deletion code</Trans>
                  </FieldLabel>
                  <Input
                    id="deletion-code"
                    autoComplete="one-time-code"
                    value={code}
                    onChange={(event) => setCode(event.target.value)}
                  />
                </Field>
              ) : null}
            </>
          )}
          <Button
            variant="destructive"
            disabled={
              pending ||
              !security ||
              (security.hasPassword && !password) ||
              (!security.hasPassword && !security.freshOidcAuth && !code.trim())
            }
            onClick={() =>
              action(async () => {
                const current = await fetchAccountSecurity();
                setSecurity(current);
                onSecurity?.(current);
                if (!current.hasPassword && !current.freshOidcAuth && !code.trim()) return;
                if (current.hasPassword && !password) return;
                // Held before asking, as for sign-out: once the account is gone, the provider's
                // session would sign straight into a new one, even if this answer is lost.
                holdSsoAutoStart();
                const result = await authClient.deleteUser(
                  current.hasPassword ? { password } : code.trim() ? { token: code.trim() } : {},
                );
                if (result.error)
                  throw new Error(authErrorText(result.error, t`Could not continue`));
                clearComposerDrafts();
                forgetSignedIn();
                window.location.assign("/sign-in");
              })
            }
          >
            <Trans>Delete account</Trans>
          </Button>
        </div>
      ) : null}
      {shownError ? (
        <Notice tone="error" className="mt-2">
          {shownError}
        </Notice>
      ) : null}
    </SettingsRow>
  );
}

/** Links the organization's SSO identity to an account that signed up another way. */
export function LinkSsoRow({
  provider: suppliedProvider,
  onSecurity,
}: {
  provider?: SignInProvider;
  onSecurity?: (security: AccountSecurity) => void;
}) {
  const { t } = useLingui();
  const provider = suppliedProvider ?? { id: "oidc", name: t`SSO` };
  const providerName = provider.id === "oidc" && provider.name === "SSO" ? t`SSO` : provider.name;
  const [error, setError] = useState<string | null>(() => {
    const code = redirectError("link", provider.id);
    return code ? authErrorText({ code }, t`Could not continue`) : null;
  });
  async function link() {
    setError(null);
    const returnTo = ssoReturnURL(false);
    const failed = ssoReturnURL(true, provider.id);
    try {
      const result = await runSessionSsoFlow(
        (disableRedirect, callbackURL) =>
          authClient.linkSocial({
            disableRedirect,
            provider: provider.id,
            callbackURL: callbackURL(returnTo),
            errorCallbackURL: callbackURL(failed),
          }),
        [returnTo, failed],
      );
      if (result.error) setError(authErrorText(result.error, t`Could not continue`));
      else if (onSecurity) onSecurity(await fetchAccountSecurity());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t`Could not continue`);
    }
  }
  return (
    <SettingsRow
      label={providerName}
      control={
        <Button variant="secondary" size="sm" onClick={() => void link()}>
          <Trans>Link {providerName}</Trans>
        </Button>
      }
    >
      {error ? (
        <Notice tone="error" className="mt-2">
          {error}
        </Notice>
      ) : null}
    </SettingsRow>
  );
}

const LINK_RETURN = "sso-link";

/** This page without an earlier redirect's result; a failed link's return is marked as one. */
export function ssoReturnURL(failedLink: boolean, providerId = "oidc"): string {
  const url = new URL(window.location.href);
  url.searchParams.delete("error");
  url.searchParams.delete(LINK_RETURN);
  if (failedLink) url.searchParams.set(LINK_RETURN, providerId);
  return url.href;
}

/** The error an SSO redirect came back with, for the flow that started it. */
export function redirectError(flow: "link" | "delete", providerId = "oidc"): string | null {
  const params = new URLSearchParams(window.location.search);
  const marker = params.get(LINK_RETURN);
  if (flow === "link" && marker !== providerId && !(marker === "1" && providerId === "oidc"))
    return null;
  return params.has(LINK_RETURN) === (flow === "link") ? params.get("error") : null;
}
