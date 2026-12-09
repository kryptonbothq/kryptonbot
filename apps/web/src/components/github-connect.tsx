// Krypton fork, November 2026 (both editions): connect GitHub's official MCP server (every toolset)
// from Integrations with a personal access token, or with Sign in with GitHub when the operator set
// up their own GitHub OAuth App (KRYPTON_GITHUB_MCP_CLIENT_ID/SECRET). The server checks the token
// once against GitHub, then saves an ordinary MCP server whose token stays in its encrypted
// Authorization header. A pasted token lives only in the masked field until it is sent. One
// connection per account; a new token replaces it.
// 2026-11-03 (owner: "after I signed shown like this. Not showing where I logged in"): once
// connected the form closes into the accounts it signed in as (@login, avatar, access, tools,
// manage on GitHub), with Add another account, Sign in again or Replace token, and Disconnect.
import type { GitHubConnectError, McpServer } from "@krypton/contracts";
import {
  GITHUB_CLASSIC_PAT_URL,
  GITHUB_PAT_URL,
  gitHubAccount,
  isGitHubMcpEndpoint,
} from "@krypton/contracts";
import { Badge, Button } from "@krypton/ui-web";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { FormEvent } from "react";
import { useEffect, useId, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { desktopConnect, usesDesktopBrowserConnect } from "../lib/desktop-connect"; // Krypton fork hook
import { useIsKryptonCloud, useKryptonClientConfig } from "../lib/krypton-features";
import { goToOAuth } from "../lib/oauth-redirect"; // Krypton fork hook
import { useSpaceQueries } from "../lib/query/query";
import { rpc } from "../lib/query/rpc";
import { errorText } from "../lib/query/user-error";
import { GitHubAccountRow } from "./github-account";
import { githubListed } from "./github-search";
import { PluginLogo, ROW_HOVER } from "./integrations/plugin-marketplace";

const APP_NAME = "GitHub";
const SITE = "https://github.com";
/** For the form's titles, worded as the other catalog forms ("Connect {0}"). */
const app = { name: APP_NAME };
const LINK_ATTRS = { target: "_blank", rel: "noopener noreferrer" } as const;

const ERRORS: Record<GitHubConnectError, MessageDescriptor> = {
  token: msg`That doesn't look like a GitHub personal access token. Create one on GitHub and paste it here (it starts with github_pat_ or ghp_).`,
  auth: msg`GitHub did not accept this token. It may be mistyped, expired or revoked. Create a new one and try again.`,
  forbidden: msg`GitHub refused this token for its MCP server. If your organisation limits personal access tokens or Copilot MCP access, ask an owner to allow it, or use a token from your own account.`,
  unreachable: msg`GitHub did not answer. Try again in a moment.`,
  rate_limited: msg`Too many tries. Wait a minute and try again.`,
  plan: msg`GitHub isn't available on this account. Contact support if you need it.`,
  expired: msg`The GitHub sign-in expired or was started by another account or workspace. Try again.`,
  oauth: msg`GitHub did not finish the sign-in. Try again.`,
  unavailable: msg`Sign in with GitHub isn't set up on this server. Use a token instead.`,
};

/** The server's reason for a refused connect, when it gave one this card knows. */
function failureReason(error: unknown): GitHubConnectError | null {
  const reason = (error as { data?: { reason?: unknown } } | null)?.data?.reason;
  return typeof reason === "string" && reason in ERRORS ? (reason as GitHubConnectError) : null;
}

/** GitHub tokens: classic (ghp_), fine-grained (github_pat_) and OAuth user tokens. */
const TOKEN_SHAPE = /^(github_pat_|ghp_|gho_|ghu_)[A-Za-z0-9_]{12,}$/;

const isGitHub = (server: McpServer) => {
  try {
    return Boolean(server.endpoint) && isGitHubMcpEndpoint(new URL(server.endpoint ?? ""));
  } catch {
    return false;
  }
};

/** The workspace's connected GitHub rows (MCP rows on GitHub's own server). */
function useGitHubRows() {
  const queries = useSpaceQueries();
  const options = queries.mcp.servers.list.queryOptions();
  const query = useQuery({
    ...options,
    retry: false,
    // The first tool check runs after saving: follow it until it has answered.
    refetchInterval: (state) =>
      (state.state.data ?? [])
        .filter(isGitHub)
        .some(
          (row) =>
            row.enabled && (row.health.status === "installing" || row.health.status === "unknown"),
        )
        ? 2000
        : false,
  });
  const queryClient = useQueryClient();
  return {
    rows: (query.data ?? []).filter(isGitHub),
    pending: query.isPending,
    refresh: () => queryClient.invalidateQueries({ queryKey: options.queryKey }),
  };
}

/** The GitHub row in Integrations: Connect, or once connected the badge and Manage. */
export function GitHubRow({ onOpen }: { onOpen: () => void }) {
  const { t } = useLingui();
  const name = APP_NAME;
  const { rows, pending } = useGitHubRows();
  const connected = rows.length > 0;
  const login = rows.map((row) => gitHubAccount(row.description)?.login).find(Boolean);
  return (
    <div
      data-testid="app-github"
      className={`flex min-w-0 items-center gap-3 rounded-xl px-2.5 py-2 ${ROW_HOVER}`}
    >
      <PluginLogo name={APP_NAME} site={SITE} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body-lg font-medium text-foreground" dir="ltr">
          {APP_NAME}
        </span>
        <span className="block truncate text-body-sm text-muted-foreground" dir="auto">
          <Trans>Repositories, issues, pull requests, Actions and more, with your own token.</Trans>
        </span>
      </span>
      {connected ? (
        <span className="flex shrink-0 flex-col items-end gap-0.5">
          <Badge variant="secondary" className="h-6" data-testid="app-github-connected">
            <Trans>Connected</Trans>
          </Badge>
          {login ? (
            <span
              className="max-w-32 truncate text-label text-muted-foreground"
              data-testid="github-card-account"
            >
              <bdi dir="ltr">@{login}</bdi>
              {rows.length > 1 ? (
                <>
                  {" "}
                  <bdi dir="ltr">+{rows.length - 1}</bdi>
                </>
              ) : null}
            </span>
          ) : null}
        </span>
      ) : null}
      <Button
        type="button"
        size="sm"
        // Krypton fork: Connect is filled so it reads as the action; Manage stays quiet.
        variant={connected ? "secondary" : "default"}
        disabled={pending}
        aria-label={connected ? t`Manage ${name}` : t`Connect ${name}`}
        onClick={onOpen}
      >
        {connected ? <Trans>Manage</Trans> : <Trans>Connect</Trans>}
      </Button>
    </div>
  );
}

/** The row, and under it the connect form once opened (and opened by a returned GitHub sign-in). */
export function GitHubSection({ query, category }: { query: string; category: string | null }) {
  const config = useKryptonClientConfig();
  const isCloud = useIsKryptonCloud();
  // Back from Sign in with GitHub (?github_code&github_state, or github_error): open the form,
  // which finishes it, and take the code out of the address bar.
  const [searchParams, setSearchParams] = useSearchParams();
  const [oauthReturn] = useState(() => readGitHubOAuthReturn(searchParams));
  const [open, setOpen] = useState(oauthReturn !== null);
  useEffect(() => {
    if (!oauthReturn) return;
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const key of ["github_code", "github_state", "github_error"]) next.delete(key);
        return next;
      },
      { replace: true },
    );
  }, []);
  if (!githubListed(query, category)) return null;
  return (
    <section data-testid="github-section" className="mt-2">
      <GitHubRow onOpen={() => setOpen(true)} />
      {open ? (
        <GitHubForm
          onDone={() => setOpen(false)}
          onCancel={() => setOpen(false)}
          signIn={config.githubSignIn}
          // Self-host without its own OAuth App: point at Krypton Cloud's one-click sign-in.
          upsellUrl={isCloud ? null : config.cloudUrl}
          oauthReturn={oauthReturn}
        />
      ) : null}
    </section>
  );
}

const inputClass =
  "h-9 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-body-lg text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 aria-invalid:border-destructive md:text-body";

/** What GitHub's sign-in hands back to Integrations (?github_code&github_state, or github_error). */
export type GitHubOAuthReturn = { code: string; state: string } | { error: string };

/** The sign-in result in the address bar, or null. */
export function readGitHubOAuthReturn(params: URLSearchParams): GitHubOAuthReturn | null {
  const code = params.get("github_code");
  const state = params.get("github_state");
  if (code && state) return { code, state };
  const error = params.get("github_error");
  return error ? { error } : null;
}

/** Each returned sign-in is finished once per page, even when the form mounts twice. */
const finishedStates = new Set<string>();

/** The connection a sign-in replaces, kept across GitHub's page while the person signs in. */
const REPLACE_KEY = "krypton.github.replace";
function takeReplaceId(): string | undefined {
  try {
    const value = sessionStorage.getItem(REPLACE_KEY) ?? undefined;
    sessionStorage.removeItem(REPLACE_KEY);
    return value;
  } catch {
    return undefined;
  }
}
function keepReplaceId(value: string | undefined) {
  try {
    if (value) sessionStorage.setItem(REPLACE_KEY, value);
    else sessionStorage.removeItem(REPLACE_KEY);
  } catch {
    // Storage off: the sign-in then adds or replaces by its login alone.
  }
}

/** What the form is open for once GitHub is connected: none (the accounts), another, or one again. */
type Editing = null | { replaceId?: string };

/**
 * Sign in with GitHub (when the server has a GitHub OAuth App), or a pasted token: link to create
 * one, the permissions to pick, Read-only, and the check. Without the OAuth App, a self-host shows
 * the token form and a note that Krypton Cloud signs in with one click.
 */
export function GitHubForm({
  onDone,
  onCancel,
  signIn = false,
  upsellUrl = null,
  oauthReturn = null,
}: {
  onDone: () => void;
  onCancel: () => void;
  /** The server has a GitHub OAuth App: Sign in with GitHub comes first. */
  signIn?: boolean;
  /** Self-host without the OAuth App: where Krypton Cloud's one-click sign-in is (never on cloud). */
  upsellUrl?: string | null;
  /** Back from GitHub's sign-in: finished here once. */
  oauthReturn?: GitHubOAuthReturn | null;
}) {
  const { i18n, t } = useLingui();
  const id = useId();
  const { rows, refresh } = useGitHubRows();
  const tokenField = useRef<HTMLInputElement>(null);
  const readOnlyField = useRef<HTMLInputElement>(null);
  // Derived, not seeded: client-config can answer after the form opens (back from GitHub).
  const [preferToken, setPreferToken] = useState(false);
  const useToken = !signIn || preferToken;
  const [error, setError] = useState<string | null>(null);
  /** Shown once after a connect: the login it signed in as ("" when GitHub did not say). */
  const [success, setSuccess] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [pending, setPending] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [editing, setEditing] = useState<Editing>(null);
  const connected = rows.length > 0;
  // Connected: the accounts, until Add another account or Sign in again opens the form.
  const showForm = !connected || editing !== null;
  const replacing = editing?.replaceId
    ? rows.find((row) => row.id === editing.replaceId)
    : undefined;
  const replacingName = replacing
    ? (gitHubAccount(replacing.description)?.login ?? null)
    : undefined;
  // Named so the title reuses the "Replace token for {name}" button label.
  const name = replacingName ? `@${replacingName}` : "";
  useEffect(() => {
    if (useToken) tokenField.current?.focus();
  }, [useToken, editing]);
  const doneButton = useRef<HTMLButtonElement>(null);
  /** Saved: back to the accounts, which say once who it signed in as. */
  async function connectedAs(row: { description?: string } | null | undefined) {
    setEditing(null);
    setError(null);
    setSuccess(gitHubAccount(row?.description)?.login ?? "");
    await refresh();
  }
  // The accounts take the place of the form: focus moves to them rather than being lost.
  useEffect(() => {
    if (success !== null && !showForm) doneButton.current?.focus();
  }, [success, showForm]);
  // A disabled input cannot take focus: after a request focus returns once it is enabled again.
  const refocus = useRef(false);
  useEffect(() => {
    if (pending || !refocus.current) return;
    tokenField.current?.focus();
    refocus.current = false;
  }, [pending]);

  const fail = (failure: unknown) => {
    const reason = failureReason(failure);
    setError(reason ? i18n._(ERRORS[reason]) : errorText(failure));
    return reason;
  };

  // Once per returned sign-in (finishedStates guards a second mount).
  useEffect(() => {
    if (!oauthReturn) return;
    if ("error" in oauthReturn) {
      setError(i18n._(msg`The GitHub sign-in was cancelled.`));
      return;
    }
    if (finishedStates.has(oauthReturn.state)) return;
    finishedStates.add(oauthReturn.state);
    setFinishing(true);
    const replaceId = takeReplaceId();
    rpc.mcp.github
      .oauthComplete(replaceId ? { ...oauthReturn, replaceId } : oauthReturn)
      .then(connectedAs)
      .catch(fail)
      .finally(() => setFinishing(false));
  }, [oauthReturn]);

  async function startSignIn() {
    setPending(true);
    setError(null);
    try {
      const { url } = await rpc.mcp.github.oauthStart({
        readOnly: readOnlyField.current?.checked ?? false,
      });
      keepReplaceId(editing?.replaceId);
      if (usesDesktopBrowserConnect()) {
        // Krypton fork hook: desktop signs in in the system browser, then lands on the web's return.
        const { answer } = await desktopConnect("github", url);
        setPending(false);
        void answer.then((values) => {
          if (values) window.location.assign(`/app?integrations&${values}`);
        }, fail);
        return;
      }
      // GitHub's sign-in takes over the page (desktop on http: an in-app window) and comes back to Integrations.
      goToOAuth(url);
    } catch (failure) {
      fail(failure);
      setPending(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSuccess(null);
    if (!useToken) return startSignIn();
    const token = tokenField.current?.value.trim() ?? "";
    if (!TOKEN_SHAPE.test(token)) {
      setInvalid(true);
      setError(i18n._(ERRORS.token));
      tokenField.current?.focus();
      return;
    }
    setPending(true);
    setError(null);
    setInvalid(false);
    try {
      const readOnly = readOnlyField.current?.checked ?? false;
      const replaceId = editing?.replaceId;
      const row = await rpc.mcp.github.connect(
        replaceId ? { token, readOnly, replaceId } : { token, readOnly },
      );
      await connectedAs(row);
    } catch (failure) {
      const reason = fail(failure);
      setInvalid(reason === "token" || reason === "auth");
      refocus.current = true;
    } finally {
      // The token lives only in the field until it is sent; clear it either way.
      if (tokenField.current) tokenField.current.value = "";
      setPending(false);
    }
  }

  const busy = pending || finishing;
  const header = (
    <div className="mb-3 flex flex-wrap items-center gap-3">
      <PluginLogo name={APP_NAME} site={SITE} />
      <p id={`${id}-title`} className="text-body font-medium">
        {!showForm ? (
          <Trans>Connected to {app.name}</Trans>
        ) : replacing ? (
          replacingName && useToken ? (
            t`Replace token for ${name}`
          ) : replacingName ? (
            <Trans>
              Sign in again as <bdi dir="ltr">@{replacingName}</bdi>
            </Trans>
          ) : (
            <Trans>Sign in to {app.name} again</Trans>
          )
        ) : connected ? (
          <Trans>Add another {app.name} account</Trans>
        ) : (
          <Trans>Connect {app.name}</Trans>
        )}
      </p>
      <span className="ms-auto flex flex-wrap items-center gap-x-4 gap-y-1">
        {showForm && useToken ? (
          <a
            className="inline-flex items-center gap-1 text-label font-medium text-primary hover:underline"
            href={GITHUB_PAT_URL}
            {...LINK_ATTRS}
          >
            <Trans>Create a token on GitHub</Trans>
          </a>
        ) : null}
        <a
          className="inline-flex items-center gap-1 text-label font-medium text-primary hover:underline"
          href="https://github.com/github/github-mcp-server"
          {...LINK_ATTRS}
        >
          <Trans>How it works</Trans>
        </a>
      </span>
    </div>
  );
  const notices = (
    <>
      {finishing ? (
        <p role="status" className="mb-3 text-body" data-testid="github-finishing">
          <Trans>Finishing the GitHub sign-in…</Trans>
        </p>
      ) : null}
      {success !== null ? (
        <p
          role="status"
          className="mb-3 rounded-md bg-success/10 px-3 py-2 text-body text-success"
          data-testid="github-success"
        >
          {success ? (
            <Trans>
              Connected as <bdi dir="ltr">@{success}</bdi>.
            </Trans>
          ) : (
            <Trans>GitHub connected.</Trans>
          )}
        </p>
      ) : null}
    </>
  );
  if (!showForm)
    return (
      <section
        className="mb-4 rounded-xl border border-border bg-muted/40 p-4"
        data-testid="github-connected"
        aria-labelledby={`${id}-title`}
        aria-busy={busy || undefined}
      >
        {header}
        {notices}
        {error ? (
          <p role="alert" className="mb-3 text-label text-destructive">
            {error}
          </p>
        ) : null}
        <ul
          className="mb-3 divide-y divide-border rounded-lg border border-border bg-background"
          data-testid="github-accounts"
        >
          {rows.map((row) => (
            <GitHubAccountRow
              key={row.id}
              row={row}
              signIn={signIn}
              onChanged={() => {
                setSuccess(null);
                void refresh();
              }}
              onReplace={(replaceId) => {
                setSuccess(null);
                setError(null);
                // A token account gets a new token: GitHub's sign-in would bring the browser's account.
                setPreferToken(gitHubAccount(row.description)?.kind === "token");
                setEditing({ replaceId });
              }}
            />
          ))}
        </ul>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-11 sm:h-9"
            disabled={busy}
            onClick={() => {
              setSuccess(null);
              setError(null);
              setEditing({});
            }}
          >
            <Trans>Add another account</Trans>
          </Button>
          <Button
            ref={doneButton}
            type="button"
            variant="ghost"
            size="sm"
            className="h-11 sm:h-9"
            onClick={onDone}
          >
            <Trans>Done</Trans>
          </Button>
        </div>
        {signIn ? (
          <p className="mt-2 text-label text-muted-foreground">
            <Trans>
              GitHub signs in with the account open in this browser. To add a different account,
              sign out of GitHub in this browser first, or use a token.
            </Trans>
          </p>
        ) : null}
      </section>
    );
  return (
    <form
      onSubmit={(event) => void submit(event)}
      className="mb-4 rounded-xl border border-border bg-muted/40 p-4"
      data-testid="github-form"
      aria-labelledby={`${id}-title`}
      aria-busy={busy || undefined}
      noValidate
    >
      {header}
      {notices}
      {useToken ? (
        <>
          <ol className="mb-2 list-decimal space-y-1 ps-5 text-label text-muted-foreground">
            <li>
              <Trans>Name the token “Krypton” and pick the repositories it may use.</Trans>
            </li>
            <li>
              <Trans>
                Repository permissions: Contents, Issues, Pull requests, Actions, Workflows,
                Discussions and Commit statuses as Read and write, Metadata as Read. Organization
                permissions: Members and Projects as Read (Projects as Read and write to edit
                boards). Leave out what you do not want agents to change.
              </Trans>
            </li>
          </ol>
          <p className="mb-4 text-label">
            <a
              className="font-medium text-primary hover:underline"
              href={GITHUB_CLASSIC_PAT_URL}
              {...LINK_ATTRS}
            >
              <Trans>Or create a classic token with the scopes filled in</Trans>
            </a>
          </p>
          <div className="max-w-md min-w-0">
            <label
              htmlFor={`${id}-token`}
              className="mb-1.5 block text-label text-muted-foreground"
            >
              <Trans>Personal access token</Trans>
            </label>
            {/* Plain masked field: no reveal button, so the token is never shown on screen. */}
            <input
              id={`${id}-token`}
              ref={tokenField}
              type="password"
              name="github-token"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              placeholder="github_pat_…"
              maxLength={256}
              dir="ltr"
              disabled={busy}
              aria-invalid={invalid ? true : undefined}
              aria-describedby={`${id}-hint${error ? ` ${id}-error` : ""}`}
              className={`${inputClass} font-mono`}
            />
          </div>
        </>
      ) : null}
      <label className="mt-3 flex items-start gap-2 text-body">
        <input
          ref={readOnlyField}
          type="checkbox"
          name="github-read-only"
          disabled={busy}
          className="mt-0.5 size-4 accent-primary"
        />
        <span>
          <Trans>Read-only</Trans>
          <span className="block text-label text-muted-foreground">
            <Trans>Agents can read GitHub but never change anything.</Trans>
          </span>
        </span>
      </label>
      <p id={`${id}-hint`} className="mt-2 text-label text-muted-foreground">
        {useToken ? (
          <Trans>
            Krypton connects to GitHub once to check the token, then stores it encrypted for this
            workspace. It is never shown again.
          </Trans>
        ) : (
          <Trans>
            You approve access on GitHub. Krypton checks it once, then stores it encrypted for this
            workspace.
          </Trans>
        )}
      </p>
      {upsellUrl && !signIn ? (
        <p className="mt-2 text-label" data-testid="github-cloud-upsell">
          <a
            className="font-medium text-primary hover:underline"
            href={upsellUrl}
            target="_blank"
            rel="noopener"
          >
            <Trans>Get one-click sign-in with Krypton Cloud</Trans>
          </a>
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-2 text-label text-destructive">
          {error}
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" className="h-11 sm:h-9" disabled={busy}>
          {!useToken ? (
            pending ? (
              <Trans>Opening GitHub…</Trans>
            ) : (
              <Trans>Sign in with GitHub</Trans>
            )
          ) : pending ? (
            <Trans>Checking…</Trans>
          ) : replacing ? (
            <Trans>Replace token</Trans>
          ) : (
            <Trans>Connect</Trans>
          )}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-11 sm:h-9"
          disabled={busy}
          onClick={() => {
            setError(null);
            setInvalid(false);
            if (connected) setEditing(null);
            else onCancel();
          }}
        >
          <Trans>Cancel</Trans>
        </Button>
        {signIn ? (
          <Button
            type="button"
            variant="link"
            size="sm"
            className="ms-auto h-11 sm:h-9"
            disabled={busy}
            onClick={() => {
              setError(null);
              setInvalid(false);
              setPreferToken(!useToken);
            }}
          >
            {useToken ? (
              <Trans>Sign in with GitHub instead</Trans>
            ) : (
              <Trans>Use a token instead</Trans>
            )}
          </Button>
        ) : null}
      </div>
    </form>
  );
}
