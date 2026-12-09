// Krypton fork, 2026-11-03 (both editions): one connected GitHub account in Integrations, after
// the owner's "Not showing where I logged in": the login and avatar it signed in as, Full access or
// Read-only, its tool count, where to manage it on GitHub, Sign in again or Replace token, and
// Disconnect behind a confirm. The login comes from the row's description (contracts github-mcp).
import type { McpServer } from "@krypton/contracts";
import { gitHubAccount } from "@krypton/contracts";
import { Button } from "@krypton/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useState } from "react";
import { rpc } from "../lib/query/rpc";

const LINK_ATTRS = { target: "_blank", rel: "noopener noreferrer" } as const;

/** What the saved connection says: checking, its tool count, or why it is not working. */
function Status({ row }: { row: Pick<McpServer, "enabled" | "health"> }) {
  if (!row.enabled) return <Trans>Turned off</Trans>;
  if (row.health.status === "ok")
    return row.health.toolCount === null ? (
      <Trans>Connected</Trans>
    ) : (
      <Trans>Connected, {row.health.toolCount} tools</Trans>
    );
  if (row.health.status === "error") return <Trans>Not working. Sign in again.</Trans>;
  return <Trans>Checking…</Trans>;
}

const avatarClass =
  "flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-muted text-body font-medium";

/** The login's GitHub avatar, or its first letter when GitHub has none to show. */
function Avatar({ login }: { login: string | null }) {
  const [failed, setFailed] = useState(false);
  if (!login || failed)
    return (
      <span className={avatarClass} aria-hidden="true">
        {login ? login[0]!.toUpperCase() : "G"}
      </span>
    );
  return (
    <img
      src={`https://github.com/${login}.png?size=80`}
      alt=""
      width={40}
      height={40}
      loading="lazy"
      referrerPolicy="no-referrer"
      className={avatarClass}
      onError={() => setFailed(true)}
    />
  );
}

/**
 * Where GitHub lets the person change what Krypton may reach through this connection: the token
 * list, or the authorized apps list (the public config never names the OAuth App's client ID).
 */
export const gitHubManageUrl = (kind: "sign-in" | "token"): string =>
  kind === "token"
    ? "https://github.com/settings/tokens"
    : "https://github.com/settings/applications";

/** 44px touch targets on phones, the compact size from sm up. */
const actionClass = "h-11 sm:h-8";

/** One connected account: who, how, what it may do; sign in again, or disconnect after a confirm. */
export function GitHubAccountRow({
  row,
  signIn,
  onReplace,
  onChanged,
}: {
  row: McpServer;
  signIn: boolean;
  onReplace: (id: string) => void;
  onChanged: () => void;
}) {
  const { t } = useLingui();
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [failed, setFailed] = useState(false);
  const account = gitHubAccount(row.description);
  const name = account ? `@${account.login}` : t`GitHub account`;
  // A token account gets a new token; GitHub's sign-in would bring the browser's own account.
  const viaSignIn = signIn && account?.kind !== "token";
  async function remove() {
    setRemoving(true);
    setFailed(false);
    try {
      await rpc.mcp.servers.remove({ id: row.id });
      onChanged();
    } catch {
      setFailed(true);
      setRemoving(false);
    }
  }
  return (
    <li className="flex flex-col gap-2 p-3" data-testid="github-account">
      <div className="flex min-w-0 items-start gap-3">
        <Avatar login={account?.login ?? null} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-body font-medium" data-testid="github-login">
            {account ? (
              <a
                className="hover:underline"
                href={`https://github.com/${account.login}`}
                {...LINK_ATTRS}
              >
                <bdi dir="ltr">{name}</bdi>
              </a>
            ) : (
              name
            )}
          </p>
          <p className="text-label text-muted-foreground" data-testid="github-status">
            <Status row={row} />
            {" · "}
            <span data-testid="github-access">
              {row.endpoint?.endsWith("/readonly") ? (
                <Trans>Read-only</Trans>
              ) : (
                <Trans>Full access</Trans>
              )}
            </span>
            {account ? (
              <>
                {" · "}
                {account.kind === "token" ? (
                  <Trans>Personal access token</Trans>
                ) : (
                  <Trans>Signed in with GitHub</Trans>
                )}
              </>
            ) : null}
          </p>
          {account ? (
            <a
              className="inline-flex min-h-11 items-center text-label font-medium text-primary hover:underline sm:min-h-7"
              href={gitHubManageUrl(account.kind)}
              data-testid="github-manage-access"
              {...LINK_ATTRS}
            >
              <Trans>Manage repository access on GitHub</Trans>
            </a>
          ) : (
            <p className="mt-1 text-label text-muted-foreground">
              <Trans>Sign in again to show which account this is.</Trans>
            </p>
          )}
        </div>
      </div>
      {confirming ? (
        <div
          className="flex flex-wrap items-center gap-2 rounded-md bg-destructive/10 p-2"
          data-testid="github-confirm-disconnect"
        >
          <span className="min-w-0 flex-1 basis-48 text-label">
            <Trans>
              Disconnect <bdi dir="ltr">{name}</bdi>? Agents lose its GitHub tools.
            </Trans>
          </span>
          <Button
            type="button"
            size="sm"
            variant="destructive"
            className={actionClass}
            disabled={removing}
            aria-label={t`Yes, disconnect ${name}`}
            onClick={() => void remove()}
          >
            {removing ? <Trans>Removing…</Trans> : <Trans>Disconnect</Trans>}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className={actionClass}
            disabled={removing}
            onClick={() => setConfirming(false)}
          >
            <Trans>Keep</Trans>
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 sm:ps-13">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className={actionClass}
            aria-label={viaSignIn ? t`Sign in again as ${name}` : t`Replace token for ${name}`}
            onClick={() => onReplace(row.id)}
          >
            {viaSignIn ? <Trans>Sign in again</Trans> : <Trans>Replace token</Trans>}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className={`${actionClass} text-muted-foreground`}
            aria-label={t`Disconnect ${name}`}
            onClick={() => {
              setFailed(false);
              setConfirming(true);
            }}
          >
            <Trans>Disconnect</Trans>
          </Button>
        </div>
      )}
      {failed ? (
        <p role="alert" className="text-label text-destructive">
          <Trans>Could not disconnect GitHub. Try again.</Trans>
        </p>
      ) : null}
    </li>
  );
}
