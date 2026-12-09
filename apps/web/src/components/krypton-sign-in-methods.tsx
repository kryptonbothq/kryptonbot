// Added for the Krypton fork, November 2026: Settings > Account > Security, the Google and Apple
// sign-ins already linked to this account, each with Unlink. Linking is the built-in LinkSsoRow.
// The last way to sign in cannot be unlinked (the server refuses it too).
import { Button } from "@krypton/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useEffect, useState } from "react";
import { authClient } from "../lib/auth/auth";
import { authErrorText } from "../lib/query/user-error";
import { SettingsRow } from "./settings/SettingsRows";

type Account = { id: string; providerId: string };
const NAMES: Record<string, string> = { google: "Google", apple: "Apple" };

export function KryptonLinkedSignIns({ onChange }: { onChange?: () => void }) {
  const { t } = useLingui();
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    void authClient
      .listAccounts()
      .then((listed) => {
        if (active)
          setAccounts(
            (listed.data ?? []).map((account) => ({
              id: account.id,
              providerId: account.providerId,
            })),
          );
      })
      // No rows rather than broken ones; the rest of Account still works.
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [attempt]);

  if (!accounts) return null;
  const linked = accounts.filter((account) => account.providerId in NAMES);
  const last = accounts.length <= 1;

  async function unlink(account: Account) {
    setPending(true);
    setError(null);
    try {
      const result = await authClient.unlinkAccount({ accountId: account.id });
      if (result.error) setError(authErrorText(result.error, t`Could not continue`));
      else {
        setAttempt((value) => value + 1);
        onChange?.();
      }
    } catch {
      setError(t`Could not continue`);
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      {linked.map((account) => (
        <SettingsRow
          key={account.id}
          label={
            <span>
              {NAMES[account.providerId]}
              <span className="ms-2 text-muted-foreground">
                <Trans>Linked</Trans>
              </span>
            </span>
          }
          control={
            <Button
              variant="secondary"
              size="sm"
              disabled={pending || last}
              title={last ? t`Add another way to sign in first` : undefined}
              onClick={() => void unlink(account)}
            >
              <Trans>Unlink</Trans>
            </Button>
          }
        />
      ))}
      {error ? (
        <p role="alert" className="px-4 py-3 text-body-sm text-destructive">
          {error}
        </p>
      ) : null}
    </>
  );
}
