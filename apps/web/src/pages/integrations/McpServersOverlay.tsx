// Modified for the Krypton fork, October 2026: application identity and runtime namespace;
// servers as a table (logo, status, tools, agents with faces, last check, actions) with Add server and each
// server's detail in a side sheet; a way back to the catalog; catalog rows managed in Integrations;
// the upstream all-bots access drives the agents picker (picking every agent means all, new ones too).

import type { McpServer, McpTransport } from "@krypton/contracts";
import { MCP_OAUTH_CLIENT_REQUIRED } from "@krypton/contracts";
import type { CatalogMcpServer, McpToolDraft } from "@krypton/core";
import {
  canShareWithOrganization,
  connectionSharingOrganization,
  deriveMcpSlug,
  isRetryableError,
  mcpHeaderEditValid,
  mcpOAuthClientInput,
  mcpOAuthIssuerHint,
  mcpServerAccountInput,
  mcpServerHeaders,
  mcpServerTakesAccounts,
  mcpToolAccess,
  organizationOfSpace,
  sameMcpServerAccess,
} from "@krypton/core";
import { fetchFresh, writeSaved } from "@krypton/core/query";
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Empty,
  EmptyDescription,
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldTitle,
  FormActions,
  Input,
  OptionSelect,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Spinner,
  Tabs,
  TabsList,
  TabsTrigger,
  Textarea,
  Toggle,
  toast,
} from "@krypton/ui-web";
import { Disclosure } from "@krypton/ui-web/components/ui/disclosure";
import { t } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  LoaderCircle,
  LogIn,
  MoreHorizontal,
  Pencil,
  Plus,
  PowerOff,
  Server,
  Trash2,
  Unplug,
  X,
} from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { BotMultiSelect } from "../../components/BotMultiSelect";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ErrorNotice } from "../../components/ErrorNotice";
import type { AgentAccess } from "../../components/integrations/agent-access";
import {
  McpOAuthClientLinks,
  McpRedirectUriField,
} from "../../components/integrations/McpOAuthClientSetup";
import { McpServerHealthLine } from "../../components/integrations/McpServerHealthLine";
import {
  AvailabilityControl,
  AvailabilityPicker,
  reachesOtherSpaces,
  useOwnSpaces,
} from "../../components/integrations/space-availability";
import { McpSignInWaiting } from "../../components/mcp-sign-in-waiting"; // Krypton fork hook
import { Notice } from "../../components/Notice";
import {
  connectMcpOauth,
  MCP_OAUTH_CHANNEL,
  mcpOAuthRedirectUri,
} from "../../lib/integrations/mcp-connect";
import { formatRelativeTime } from "../../lib/locale/relative-time";
import { desktopBridge } from "../../lib/platform/desktop";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { useBoundSpaceId, useSpaceRpc } from "../../lib/query/space-rpc";
import type { ErrorDetails } from "../../lib/query/user-error";
import { errorCode, errorDetails, errorText } from "../../lib/query/user-error";
import { useOrganizations } from "../../lib/spaces/organizations";
import { ToolPermissions } from "../plugins/tool-permissions";
import { McpServerAccountForm } from "./McpServerAccountForm";
import { emptyMcpServerDraft } from "./McpServerForm";
import { useMcpAccess } from "./use-mcp-access";

/** How often the list is re-read while a server installs its package or is being tested. */
const INSTALL_POLL_MS = 2500;

type EnvRow = { id: number; name: string; value: string; file: boolean };

/** How an env value asks Krypton to inject the granted OAuth access token. */
const oauthEnvReference = "{{oauth.access_token}}";

let nextEnvRowId = 0;
const emptyEnvRow = (): EnvRow => ({
  id: nextEnvRowId++,
  name: "",
  value: "",
  file: false,
});

/** Environment variable names the server accepts: capitals, digits, and underscores. */
function envName(value: string): string {
  return value
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, "_")
    .replace(/^(?=[0-9])/, "_");
}

function oauthStatusText(server: McpServer): string | null {
  if (server.oauthStatus === "connected") return t`OAuth connected`;
  if (server.oauthStatus === "reconnect") return t`OAuth expired`;
  return server.hasSecret ? t`Credential saved` : null;
}

/** A server whose authorization server cannot register a client until the user enters one. */
function needsOAuthClient(server: McpServer): boolean {
  return server.health.code === MCP_OAUTH_CLIENT_REQUIRED && !server.oauthClientId;
}

type ServerStatus = "connected" | "needs_sign_in" | "not_working" | "checking" | "off" | "unknown";

/** Whether this server can sign in through the browser (remote, or stdio with an OAuth client). */
const canOAuth = (server: McpServer) =>
  server.transport !== "stdio" || Boolean(server.oauthClientId);

/** The one-word summary on a server card; the health line below it keeps the details. */
function serverStatus(server: McpServer, checking: boolean): ServerStatus {
  if (checking || server.health.status === "installing") return "checking";
  if (!server.enabled) return "off";
  if (server.health.status === "ok") return "connected";
  if (server.oauthStatus === "reconnect") return "needs_sign_in";
  // A failed check is the real problem; a server that needs its sign-in answers with a pending
  // account (status "unknown"), and one that needs an OAuth client says so in its code.
  if (server.health.status === "error" && server.health.code !== MCP_OAUTH_CLIENT_REQUIRED)
    return "not_working";
  const signInMissing =
    server.oauthStatus === "none" &&
    canOAuth(server) &&
    !server.hasSecret &&
    server.headerKeys.length === 0;
  if (signInMissing) return "needs_sign_in";
  return server.health.status === "error" ? "not_working" : "unknown";
}

const STATUS_PILL: Record<ServerStatus, string> = {
  connected: "border-success/30 bg-success/10 text-success",
  needs_sign_in: "border-warning/30 bg-warning/10 text-warning",
  not_working: "border-destructive/30 bg-destructive/10 text-destructive",
  checking: "border-border bg-muted text-muted-foreground",
  off: "border-border bg-muted text-muted-foreground",
  unknown: "border-border bg-muted text-muted-foreground",
};

function StatusPill({ status }: { status: ServerStatus }) {
  return (
    <span
      data-testid="mcp-status"
      data-status={status}
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-caption font-medium ${STATUS_PILL[status]}`}
    >
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {status === "connected" ? (
        <Trans>Connected</Trans>
      ) : status === "needs_sign_in" ? (
        <Trans>Needs sign-in</Trans>
      ) : status === "not_working" ? (
        <Trans>Not working</Trans>
      ) : status === "off" ? (
        <Trans>Off</Trans>
      ) : status === "checking" ? (
        <Trans>Checking…</Trans>
      ) : (
        <Trans>Not checked yet</Trans>
      )}
    </span>
  );
}

/** Krypton fork hook: the bot ids the agents picker shows checked for an access setting. */
function accessBotIds(access: AgentAccess, bots: readonly { id: string }[]): string[] {
  return access.allBots ? bots.map((bot) => bot.id) : access.botIds;
}

/** Krypton fork hook: the picker's ids as access; every agent picked means all, new ones too. */
function botIdsAccess(botIds: string[], bots: readonly { id: string }[]): AgentAccess {
  const chosen = new Set(botIds);
  return { allBots: bots.length > 0 && bots.every((bot) => chosen.has(bot.id)), botIds };
}

function oauthActionLabel(server: McpServer, pending: boolean): string {
  if (pending) return t`Connecting…`;
  return server.oauthStatus === "none" ? t`Sign in` : t`Sign in again`;
}

/** Whether the browser sign-in is offered; a connected grant is renewed with Disconnect, then Sign in. */
const canSignIn = (server: McpServer) =>
  canOAuth(server) && server.oauthStatus !== "connected" && !needsOAuthClient(server);

const canDisconnect = (server: McpServer) => canOAuth(server) && server.oauthStatus !== "none";

/**
 * Columns shared by the table header and every row, from lg up: the rem minimums need about
 * 770px at the Larger text size, so narrower widths stack.
 */
const ROW_GRID =
  "lg:grid-cols-[minmax(0,1.6fr)_minmax(7rem,0.8fr)_3.5rem_minmax(8rem,1fr)_5.5rem_9.5rem] lg:items-center lg:gap-4";

/** One configured server as a table row: which it is, status, tools, agents, last check, actions. */
function ServerRow({
  server,
  status,
  checking,
  bots,
  assignedIds,
  assignmentsReady,
  oauthPending,
  toggling,
  onOpen,
  onEdit,
  onSignIn,
  onTest,
  onDisconnect,
  onDelete,
  onBotsChange,
  onToggle,
  account = false,
  onAddAccount,
}: {
  server: McpServer;
  status: ServerStatus;
  checking: boolean;
  bots: Parameters<typeof BotMultiSelect>[0]["bots"];
  assignedIds: string[];
  assignmentsReady: boolean;
  oauthPending: boolean;
  toggling: boolean;
  onOpen: () => void;
  onEdit: () => void;
  onSignIn: () => void;
  onTest: () => void;
  onDisconnect: () => void;
  onDelete: () => void;
  onBotsChange: (botIds: string[]) => void;
  onToggle: (enabled: boolean) => void;
  /** Another account of a server: set under it, indented. */
  account?: boolean;
  /** Offered when the server takes more accounts. */
  onAddAccount?: () => void;
}) {
  const { t } = useLingui();
  const health = server.health;
  // A catalog row is changed in Integrations: no edit, no turning off, no availability here.
  const managed = Boolean(server.managed);
  // An organization server another member added is theirs to change; this member only uses it.
  const canManage = manageable(server);
  const signInFirst =
    canManage && server.enabled && status === "needs_sign_in" && canSignIn(server);
  const checked =
    health.checkedAt && status !== "checking" ? formatRelativeTime(health.checkedAt) : null;
  const location = server.endpoint ?? server.command ?? server.slug;
  const label = (text: ReactNode) => (
    <span className="text-caption text-muted-foreground lg:hidden">{text}</span>
  );
  return (
    <li
      data-testid={`mcp-server-${server.id}`}
      className={`grid grid-cols-2 gap-x-3 gap-y-2.5 px-4 py-3.5 transition-colors hover:bg-muted/40 ${account ? "ps-10 " : ""}${ROW_GRID}`}
    >
      <button
        type="button"
        onClick={onOpen}
        aria-label={t`Open ${server.name}`}
        className="group col-span-2 flex min-w-0 items-center gap-3 rounded-md text-start outline-none focus-visible:ring-2 focus-visible:ring-ring lg:col-span-1"
      >
        <span className="min-w-0">
          <span className="flex items-center gap-2">
            <span className="truncate font-medium text-foreground underline-offset-2 group-hover:underline">
              {server.name}
            </span>
            <Badge variant="outline" className="h-5 shrink-0 px-1.5 text-caption uppercase">
              {server.transport.replace("_", " ")}
            </Badge>
          </span>
          <span
            dir="ltr"
            className="mt-0.5 block truncate text-start font-mono text-caption text-muted-foreground"
            title={location}
          >
            {location}
          </span>
          {managed ? (
            <span className="mt-0.5 block text-caption text-muted-foreground">
              <Trans>Managed in Integrations</Trans>
            </span>
          ) : null}
          {server.organization ? (
            <span className="mt-0.5 block text-caption text-muted-foreground">
              <Trans>Organization</Trans>
            </span>
          ) : null}
        </span>
      </button>
      <div className="flex min-w-0 flex-col items-start gap-1">
        {label(<Trans>Status</Trans>)}
        <StatusPill status={status} />
        {health.code === MCP_OAUTH_CLIENT_REQUIRED ? (
          <span className="text-caption text-destructive">
            <Trans>Needs an OAuth client ID</Trans>
          </span>
        ) : null}
      </div>
      <div className="flex flex-col gap-1">
        {label(<Trans>Tools</Trans>)}
        <span data-testid="mcp-tools" className="text-body tabular-nums text-foreground">
          {health.toolCount ?? "—"}
        </span>
      </div>
      <div className="col-span-2 flex min-w-0 flex-col gap-1 lg:col-span-1">
        {label(<Trans>Agents</Trans>)}
        {server.organization ? (
          <span className="text-label text-muted-foreground">
            <Trans>Organization</Trans>
          </span>
        ) : bots.length > 0 ? (
          <BotMultiSelect
            bots={bots}
            value={assignedIds}
            onChange={onBotsChange}
            disabled={!assignmentsReady || !canManage}
            label={t`Agents that can use ${server.name}`}
          />
        ) : (
          <span className="text-label text-muted-foreground">
            <Trans>No agents</Trans>
          </span>
        )}
      </div>
      <div className="flex flex-col gap-1">
        {label(<Trans>Last checked</Trans>)}
        <span className="text-label text-muted-foreground">{checked ?? "—"}</span>
      </div>
      {/* Wraps so a long translated "Sign in again" stays inside its column. */}
      <div className="flex flex-wrap items-center justify-end gap-1.5 self-end lg:self-center">
        {canManage ? (
          <>
            {!server.enabled && !managed ? (
              <Button type="button" size="sm" disabled={toggling} onClick={() => onToggle(true)}>
                <Trans>Turn on</Trans>
              </Button>
            ) : null}
            {signInFirst ? (
              <Button type="button" size="sm" disabled={oauthPending} onClick={onSignIn}>
                {oauthActionLabel(server, oauthPending)}
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={checking || health.status === "installing"}
              onClick={onTest}
            >
              {checking ? (
                <>
                  <LoaderCircle aria-hidden="true" className="animate-spin" />
                  <Trans>Testing…</Trans>
                </>
              ) : (
                <Trans>Test</Trans>
              )}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label={t`More actions for ${server.name}`}
                render={<Button variant="ghost" size="icon-sm" className="text-muted-foreground" />}
              >
                <MoreHorizontal />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-auto min-w-40">
                {managed ? null : (
                  <DropdownMenuItem onClick={onEdit}>
                    <Pencil aria-hidden="true" />
                    <Trans>Edit</Trans>
                  </DropdownMenuItem>
                )}
                {onAddAccount ? (
                  <DropdownMenuItem onClick={onAddAccount}>
                    <Plus aria-hidden="true" />
                    <Trans>Add account</Trans>
                  </DropdownMenuItem>
                ) : null}
                {server.enabled && canSignIn(server) && !signInFirst ? (
                  <DropdownMenuItem disabled={oauthPending} onClick={onSignIn}>
                    <LogIn aria-hidden="true" />
                    {oauthActionLabel(server, oauthPending)}
                  </DropdownMenuItem>
                ) : null}
                {canDisconnect(server) ? (
                  <DropdownMenuItem disabled={oauthPending} onClick={onDisconnect}>
                    <Unplug aria-hidden="true" />
                    <Trans>Disconnect</Trans>
                  </DropdownMenuItem>
                ) : null}
                {server.enabled && !managed ? (
                  <DropdownMenuItem disabled={toggling} onClick={() => onToggle(false)}>
                    <PowerOff aria-hidden="true" />
                    <Trans>Turn off</Trans>
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onClick={onDelete}>
                  <Trash2 aria-hidden="true" />
                  <Trans>Remove</Trans>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        ) : null}
      </div>
    </li>
  );
}

/** Older APIs leave it out, and every server they list is the member's own. */
function manageable(server: McpServer): boolean {
  return server.manageable !== false;
}

export function McpServersOverlay({
  onClose,
  onBack,
  startAdding,
  editServerId,
  stdioEnabled,
}: {
  onClose: () => void;
  /** Returns to the integrations catalog the list was opened from. */
  onBack?: () => void;
  startAdding?: { botId?: string; catalog?: CatalogMcpServer; onBack: () => void };
  /** Opens with this server's form, as an import's setup checklist does. */
  editServerId?: string;
  /** Whether this deployment runs stdio servers. */
  stdioEnabled: boolean;
}) {
  const { t } = useLingui();
  const [editing, setEditing] = useState<McpServer | null>(null);
  // Krypton fork: the server whose tool permissions the side sheet lists (listing launches it).
  const [toolsOpenId, setToolsOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(Boolean(startAdding));
  /** The server another account is being added to, with that account's fields. */
  const [accountOf, setAccountOf] = useState<McpServer | null>(null);
  const [accountDraft, setAccountDraft] = useState(() => emptyMcpServerDraft("streamable_http"));
  /** Spaces a new server is limited to; unset means every space. */
  const [spaceIds, setSpaceIds] = useState<string[] | undefined>(undefined);
  // A catalog row opened for its status (it has no settings form here).
  const [detailId, setDetailId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<McpServer | null>(null);
  const [formAccess, setFormAccess] = useState<AgentAccess>(
    startAdding?.botId ? { allBots: false, botIds: [startAdding.botId] } : { allBots: true, botIds: [] },
  );
  /** A new server is added for the whole organization instead of only the member. */
  const [shareWithOrganization, setShareWithOrganization] = useState(false);
  const [transport, setTransport] = useState<McpTransport>("streamable_http");
  const [name, setName] = useState(startAdding?.catalog?.name ?? "");
  const [endpoint, setEndpoint] = useState(startAdding?.catalog?.source ?? "");
  const [secret, setSecret] = useState("");
  const [headerName, setHeaderName] = useState(
    startAdding?.catalog?.auth?.headerName ?? "Authorization",
  );
  const [headerValue, setHeaderValue] = useState("");
  const [oauthClientId, setOauthClientId] = useState("");
  const [oauthClientSecret, setOauthClientSecret] = useState("");
  const [oauthAuthorizationServer, setOauthAuthorizationServer] = useState("");
  const [oauthScope, setOauthScope] = useState("");
  const [oauthParams, setOauthParams] = useState("");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [focusOAuthClient, setFocusOAuthClient] = useState(false);
  const oauthClientIdInput = useRef<HTMLInputElement>(null);
  const [command, setCommand] = useState("");
  const [args, setArgs] = useState("");
  const [verbatimResults, setVerbatimResults] = useState(false);
  const [envRows, setEnvRows] = useState<EnvRow[]>(() => [emptyEnvRow()]);
  const [error, setError] = useState<ErrorDetails | null>(null);
  const [saving, setSaving] = useState(false);
  const [oauthPending, setOauthPending] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [testingIds, setTestingIds] = useState<Set<string>>(() => new Set());
  const rpc = useSpaceRpc();
  const boundSpaceId = useBoundSpaceId();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const serversOptions = queries.mcp.servers.list.queryOptions();
  const serversQuery = useQuery({
    ...serversOptions,
    // A freshly saved stdio server installs its package in the background, so its health
    // moves installing -> ok/error on its own, and a test can spend minutes installing.
    // Re-read the list while either is true so the card follows along; a refused request
    // stops it.
    refetchInterval: (query) => {
      const error = query.state.error;
      if (error && !isRetryableError(error)) return false;
      const installing = query.state.data?.some((server) => server.health.status === "installing");
      return testingIds.size > 0 || installing ? INSTALL_POLL_MS : false;
    },
  });
  const {
    botsOptions,
    assignmentsOptions,
    bots,
    assignmentsReady,
    agentsSave,
    accessError,
    accessOf,
    setServerAgents: saveServerAgents,
    loadFailed: accessFailed,
  } = useMcpAccess();
  const mcpBrowser = desktopBridge()?.mcpBrowser;
  const servers = serversQuery.data ?? [];
  const spaces = useOwnSpaces();
  const spaceCount = spaces.length;
  const { organizations, activeOrganizationId } = useOrganizations();
  // The organization of the Space this overlay saves to, not the one another tab selected. An
  // overlay that follows the selection, or a shell bound to no Space, acts in the Space the
  // server resolves, which `me` names.
  const me = useQuery({
    ...queries.me.queryOptions(),
    enabled: typeof boundSpaceId !== "string",
  }).data;
  const actingSpaceId = boundSpaceId ?? me?.spaceId;
  const organization =
    boundSpaceId === undefined
      ? organizations.find((candidate) => candidate.id === activeOrganizationId)
      : organizationOfSpace(organizations, actingSpaceId);
  const organizationName = connectionSharingOrganization(organization);
  const accessQuery = useQuery({
    ...queries.mcp.servers.spaceAccess.queryOptions(),
    enabled: canShareWithOrganization(organization),
  });
  const access = canShareWithOrganization(organization) ? accessQuery.data : undefined;
  /** Organization servers the member's Space does not use yet, so a picker can add them. */
  const excluded =
    access?.servers.filter((item) => !servers.some((server) => server.id === item.id)) ?? [];
  function spacePicker(item: NonNullable<typeof access>["servers"][number]) {
    return (
      <AvailabilityControl
        kind="mcpServer"
        id={item.id}
        availability={item.availability}
        options={access?.spaces}
        onChanged={() => Promise.all([accessQuery.refetch(), serversQuery.refetch()])}
      />
    );
  }
  const loadFailed = accessQuery.isError || serversQuery.isError || accessFailed;
  const shownError =
    error ?? accessError ?? (loadFailed ? errorDetails(t`Could not load MCP servers`) : null);

  /** Clears what the last action reported, before the next one runs. */
  function clearError() {
    setError(null);
    agentsSave.reset();
  }

  /** Reads everything again with requests sent after a change. */
  async function refresh() {
    await Promise.all([
      fetchFresh(queryClient, serversOptions),
      ...(canShareWithOrganization(organization) ? [accessQuery.refetch()] : []),
      fetchFresh(queryClient, botsOptions),
      fetchFresh(queryClient, assignmentsOptions),
    ]);
  }

  const openedEditServer = useRef(false);
  useEffect(() => {
    if (!editServerId || openedEditServer.current) return;
    const server = servers.find((item) => item.id === editServerId);
    if (!server || !manageable(server) || !assignmentsReady) return;
    openedEditServer.current = true;
    // A catalog row is changed in Integrations; its card here says so.
    if (!server.managed) startEditing(server);
  }, [editServerId, servers, assignmentsReady]);

  useEffect(() => {
    // BroadcastChannel instead of window.opener messaging: provider login
    // pages with COOP sever the opener link, but the channel is origin-scoped
    // and unaffected.
    const channel = new BroadcastChannel(MCP_OAUTH_CHANNEL);
    channel.onmessage = (event: MessageEvent) => {
      if ((event.data as { type?: string } | null)?.type !== "mcp-oauth-complete") return;
      setOauthPending(null);
      void refresh().catch(() => undefined);
    };
    return () => channel.close();
  }, [queries]);

  const duplicateNames = new Set(
    envRows
      .filter(
        (row, index) =>
          row.name &&
          envRows.some(
            (other, otherIndex) =>
              otherIndex !== index && envName(other.name) === envName(row.name),
          ),
      )
      .map((row) => row.name),
  );

  /** Closes the side sheet, with every field back to empty. */
  function resetForm() {
    setEditing(null);
    setAdding(false);
    setDetailId(null);
    setToolsOpenId(null);
    setAccountOf(null);
    setAccountDraft(emptyMcpServerDraft("streamable_http"));
    setSpaceIds(undefined);
    setFormAccess({ allBots: true, botIds: [] });
    setShareWithOrganization(false);
    if (!stdioEnabled) setTransport("streamable_http");
    setName("");
    setEndpoint("");
    setSecret("");
    setHeaderName("Authorization");
    setHeaderValue("");
    setOauthClientId("");
    setOauthClientSecret("");
    setOauthAuthorizationServer("");
    setOauthScope("");
    setOauthParams("");
    setAdvancedOpen(false);
    setCommand("");
    setArgs("");
    setVerbatimResults(false);
    setEnvRows([emptyEnvRow()]);
  }

  /** Stored values are never sent back to the client, so a blank one keeps what is stored. */
  function startEditing(server: McpServer, showOAuthClient = needsOAuthClient(server)) {
    resetForm();
    clearError();
    setEditing(server);
    setFormAccess(accessOf(server));
    setName(server.name);
    setTransport(server.transport);
    setEndpoint(server.endpoint ?? "");
    setCommand(server.command ?? "");
    setVerbatimResults(server.verbatimResults);
    setHeaderName(server.headerKeys[0] ?? "Authorization");
    // The ID and authorization server show; the secret, scope and parameters stay blank.
    setOauthClientId(server.oauthClientId ?? "");
    setOauthAuthorizationServer(server.oauthAuthorizationServer ?? "");
    const rows = [
      ...server.envKeys.map((name) => ({ ...emptyEnvRow(), name })),
      ...server.fileKeys.map((name) => ({ ...emptyEnvRow(), name, file: true })),
    ];
    if (rows.length > 0) setEnvRows(rows);
    if (showOAuthClient) {
      setAdvancedOpen(true);
      setFocusOAuthClient(true);
    }
  }

  useEffect(() => {
    if (!focusOAuthClient || !advancedOpen) return;
    oauthClientIdInput.current?.focus();
    setFocusOAuthClient(false);
  }, [focusOAuthClient, advancedOpen]);

  async function saveServer() {
    if (transport === "stdio" && duplicateNames.size > 0) return;
    clearError();
    if (!name.trim()) {
      setError(errorDetails(t`Add a server name.`));
      return;
    }
    if (transport !== "stdio" && !endpoint.trim()) {
      setError(errorDetails(t`Add an HTTPS server URL.`));
      return;
    }
    if (transport === "stdio" && !command.trim()) {
      setError(errorDetails(t`Add a stdio command.`));
      return;
    }
    // A stdio server has no URL to discover its OAuth provider from.
    if (transport === "stdio" && oauthClientId.trim() && !oauthAuthorizationServer.trim()) {
      setAdvancedOpen(true);
      setError(errorDetails(t`Add the OAuth client's authorization server.`));
      return;
    }
    setSaving(true);
    try {
      const slug = deriveMcpSlug(name);
      const headers = mcpServerHeaders({
        storedKeys: editing?.headerKeys ?? [],
        name: headerName,
        value: headerValue,
      });
      const oauthEdit = {
        clientId: oauthClientId,
        clientSecret: oauthClientSecret,
        scope: oauthScope,
        params: oauthParams,
        stored: editing,
      };
      const envEntries = (file: boolean) =>
        Object.fromEntries(
          envRows
            .filter((row) => row.name && row.file === file)
            .map((row) => [row.name, row.value]),
        );
      const config =
        transport === "stdio"
          ? {
              slug,
              name: name.trim(),
              transport,
              command: command.trim(),
              args: args.split(/\s+/).filter(Boolean),
              env: envEntries(false),
              files: envEntries(true),
              secret: secret || undefined,
              oauthClient: mcpOAuthClientInput({
                ...oauthEdit,
                authorizationServer: oauthAuthorizationServer,
              }),
              enabled: true,
              verbatimResults,
            }
          : {
              slug,
              name: name.trim(),
              transport,
              endpoint: endpoint.trim(),
              headers,
              secret: secret || undefined,
              oauthClient: mcpOAuthClientInput(oauthEdit),
              enabled: true,
              verbatimResults,
            };
      if (editing) {
        const update = {
          id: editing.id,
          config: {
            ...config,
            slug: editing.slug,
            description: editing.description,
            enabled: editing.enabled,
          },
        };
        await (sameMcpServerAccess(formAccess, accessOf(editing))
          ? rpc.mcp.servers.update(update)
          : rpc.mcp.servers.save({ ...update, access: formAccess }));
        await refresh();
        resetForm();
        return;
      }
      const created = shareWithOrganization
        ? await rpc.mcp.servers.createForOrganization(config)
        : spaceIds
          ? await rpc.mcp.servers.createInSpaces({ config, access: formAccess, spaceIds })
          : formAccess.allBots
            ? await rpc.mcp.servers.create(config)
            : await rpc.mcp.servers.createForBots({ config, botIds: formAccess.botIds });
      await refresh();
      resetForm();
      if (startAdding?.catalog?.auth?.type === "oauth" && transport !== "stdio") {
        setSaving(false);
        await connectOAuth(created);
        return;
      }
      // A remote server is checked in the background; wait for that check so a server
      // that cannot work as entered says so now. It starts after the refresh, whose read
      // the test's cache write would otherwise cancel.
      if (created.health.status === "unknown" && !created.health.checkedAt)
        void testServer(created, false);
    } catch (err) {
      setError(errorDetails(err, editing ? t`Could not save` : t`Could not add MCP server`));
    } finally {
      setSaving(false);
    }
  }

  function startAddingAccount(server: McpServer) {
    resetForm();
    clearError();
    // The form follows its server's transport, and the account sends its own value under the
    // header name its server uses.
    setAccountDraft({
      ...emptyMcpServerDraft(server.transport),
      ...(server.headerKeys[0] ? { headerName: server.headerKeys[0] } : {}),
    });
    setAccountOf(server);
  }

  async function saveAccount(server: McpServer) {
    clearError();
    setSaving(true);
    try {
      await rpc.mcp.servers.addAccount(mcpServerAccountInput(server.id, accountDraft, server));
      await refresh();
      resetForm();
    } catch (err) {
      setError(errorDetails(err, t`Could not add account`));
    } finally {
      setSaving(false);
    }
  }

  function updateEnvRow(id: number, patch: Partial<EnvRow>) {
    setEnvRows((rows) => rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  }

  async function connectOAuth(server: McpServer) {
    clearError();
    setOauthPending(server.id);
    try {
      const result = await connectMcpOauth(server.id, boundSpaceId);
      if (result !== "cancelled") setOauthPending(null);
      await refresh();
      if (result === "connected") return;
      if (result === "already_connected") {
        setError(
          errorDetails(
            t`This server is already connected. Disconnect it first to authorize again.`,
          ),
        );
        return;
      }
      if (result === "authorization_not_requested") {
        setError(errorDetails(t`This server did not request browser authorization.`));
        return;
      }
      setOauthPending((current) => (current === server.id ? null : current));
    } catch (err) {
      setOauthPending(null);
      if (errorCode(err) === MCP_OAUTH_CLIENT_REQUIRED) {
        startEditing(server, true);
        void refresh().catch(() => undefined);
      }
      setError(errorDetails(err, t`Could not start OAuth`));
    }
  }

  /** The agents picker gives exactly `botIds` this server; every agent picked means all bots. */
  function setServerBots(server: McpServer, botIds: string[]) {
    setServerAgents(server, botIdsAccess(botIds, bots));
  }

  function setServerAgents(server: McpServer, access: AgentAccess) {
    if (!assignmentsReady) return;
    clearError();
    saveServerAgents(server, access);
    // The open sheet's form saves its access too: keep it on what was just stored.
    if (editing?.id === server.id) setFormAccess(access);
  }

  const removeServer = useSave({
    save: async (id: string, client) => {
      await client.mcp.servers.remove({ id });
      // A server added again gets a fresh jar anyway; this drops the old one.
      await mcpBrowser?.clear(id).catch(() => undefined);
    },
    stale: [
      serversOptions.queryKey,
      queries.mcp.servers.spaceAccess.key(),
      botsOptions.queryKey,
      assignmentsOptions.queryKey,
    ],
    onSaved: (_, id) => {
      if (editing?.id === id) resetForm();
      setDeleting(null);
    },
  });

  function askDelete(server: McpServer) {
    clearError();
    removeServer.reset();
    setDeleting(server);
  }

  async function testServer(server: McpServer, announce = true) {
    clearError();
    setTestingIds((current) => new Set(current).add(server.id));
    try {
      const updated = await rpc.mcp.servers.test({ id: server.id });
      await writeSaved(queryClient, serversOptions.queryKey, (current) =>
        (current ?? []).map((item) => (item.id === updated.id ? updated : item)),
      );
      if (!announce) return;
      if (updated.health.status === "ok") {
        toast.success(t`${updated.name} is running`);
      } else if (updated.health.status === "error") {
        toast.error(t`${updated.name} is not working`);
      }
    } catch (err) {
      setError(errorDetails(err, t`Could not test MCP server`));
    } finally {
      setTestingIds((current) => {
        const next = new Set(current);
        next.delete(server.id);
        return next;
      });
    }
  }

  async function setServerEnabled(server: McpServer, enabled: boolean) {
    clearError();
    setTogglingId(server.id);
    try {
      const updated = await rpc.mcp.servers.update({ id: server.id, enabled });
      await writeSaved(queryClient, serversOptions.queryKey, (current) =>
        (current ?? []).map((item) => (item.id === updated.id ? updated : item)),
      );
    } catch (err) {
      setError(errorDetails(err, t`Could not save`));
    } finally {
      setTogglingId(null);
    }
  }

  async function disconnectOAuth(server: McpServer) {
    clearError();
    try {
      setOauthPending(server.id);
      // Forget the provider's cookies too, so the next Connect can pick another account.
      await mcpBrowser?.clear(server.id);
      await rpc.mcp.oauth.disconnect({ serverId: server.id });
      await refresh();
    } catch (err) {
      setError(errorDetails(err, t`Could not disconnect OAuth`));
    } finally {
      setOauthPending(null);
    }
  }

  const assignedBotIds = (server: McpServer) => accessBotIds(accessOf(server), bots);

  /** The server the side sheet shows (being edited, or a catalog row opened), as read now. */
  const sheetId = editing?.id ?? detailId;
  const sheetServer = sheetId ? (servers.find((item) => item.id === sheetId) ?? editing) : null;
  const sheetOpen = adding || sheetServer !== null || accountOf !== null;

  function openAddForm() {
    resetForm();
    clearError();
    setAdding(true);
  }

  /** Closes the add form; one opened from a catalog row goes back to that row's catalog. */
  function closeSheet() {
    if (adding && startAdding) startAdding.onBack();
    else resetForm();
  }

  /** A row opens its detail: status and agents, then the settings form unless Integrations or an organization owns it. */
  function openServer(server: McpServer) {
    if (server.managed || !manageable(server)) {
      resetForm();
      setDetailId(server.id);
    } else startEditing(server);
  }

  function statusPanel(server: McpServer) {
    const checking = testingIds.has(server.id);
    const status = serverStatus(server, checking);
    const statusText = oauthStatusText(server);
    const working = server.health.status === "ok" && !checking;
    // An organization server another member added is theirs to change; this member only uses it.
    const canManage = manageable(server);
    const toolCount = working ? server.health.toolCount : null;
    const shared =
      server.organization && canManage
        ? access?.servers.find((item) => item.id === server.id)
        : undefined;
    // Listing launches the server, which only someone who manages it may do.
    const listsTools = canManage && (Boolean(toolCount) || server.organizationTools !== undefined);
    return (
      <section className="flex flex-col gap-4 rounded-xl border border-border bg-background/40 p-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-body-sm font-medium text-foreground">
            <Trans>Status</Trans>
          </h3>
          <StatusPill status={status} />
        </div>
        <div className="-mt-2">
          <McpServerHealthLine health={server.health} checking={checking} />
          {statusText ? (
            <p
              className={`mt-1.5 text-caption ${server.oauthStatus === "reconnect" ? "text-warning" : "text-muted-foreground"}`}
            >
              {statusText}
            </p>
          ) : null}
          {server.managed ? (
            <p className="mt-2 text-label text-muted-foreground">
              <Trans>Managed in Integrations. Change or disconnect it there.</Trans>
            </p>
          ) : null}
          {server.organization ? (
            <p className="mt-2 text-label text-muted-foreground">
              <Trans>Organization</Trans>
            </p>
          ) : null}
        </div>
        {canManage ? (
          <div className="flex flex-wrap gap-2">
            {server.enabled && canSignIn(server) ? (
              <Button
                type="button"
                size="sm"
                variant={status === "needs_sign_in" ? "default" : "outline"}
                disabled={oauthPending === server.id}
                onClick={() => void connectOAuth(server)}
              >
                {oauthActionLabel(server, oauthPending === server.id)}
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={checking || server.health.status === "installing"}
              onClick={() => void testServer(server)}
            >
              {checking ? (
                <>
                  <LoaderCircle aria-hidden="true" className="animate-spin" />
                  <Trans>Testing…</Trans>
                </>
              ) : (
                <Trans>Test connection</Trans>
              )}
            </Button>
            {canDisconnect(server) ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={oauthPending === server.id}
                onClick={() => void disconnectOAuth(server)}
              >
                <Trans>Disconnect</Trans>
              </Button>
            ) : null}
          </div>
        ) : null}
        {bots.length > 0 && !server.organization ? (
          <div className="flex flex-col gap-1.5">
            <h3 className="text-body-sm font-medium text-foreground">
              <Trans>Agents</Trans>
            </h3>
            <BotMultiSelect
              bots={bots}
              value={assignedBotIds(server)}
              onChange={(next) => setServerBots(server, next)}
              disabled={!assignmentsReady || agentsSave.pending || !canManage}
              label={t`Agents that can use ${server.name}`}
            />
          </div>
        ) : null}
        {listsTools ? (
          <div className="flex flex-col gap-1.5">
            <h3 className="text-body-sm font-medium text-foreground">
              <Trans>Tool permissions</Trans>
            </h3>
            {toolsOpenId === server.id ? (
              <McpServerTools key={server.id} server={server} />
            ) : (
              <div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setToolsOpenId(server.id)}
                >
                  <Trans>Show tools</Trans>
                </Button>
              </div>
            )}
          </div>
        ) : null}
        {server.installId || server.managed || server.organization || !canManage ? null : (
          <AvailabilityControl
            kind="mcpServer"
            id={server.id}
            availability={server.availability}
            onChanged={() => serversQuery.refetch()}
          />
        )}
        {shared ? spacePicker(shared) : null}
      </section>
    );
  }

  const serverIds = new Set(servers.map((server) => server.id));
  /** A server's accounts sit under it; one whose server is gone stands on its own. */
  const accountsOf = (server: McpServer) =>
    servers.filter((account) => account.accountOfId === server.id);
  const topLevel = servers.filter(
    (server) => !server.accountOfId || !serverIds.has(server.accountOfId),
  );

  function renderRow(server: McpServer, account: boolean) {
    const checking = testingIds.has(server.id);
    return (
      <ServerRow
        key={server.id}
        server={server}
        status={serverStatus(server, checking)}
        checking={checking}
        bots={bots}
        assignedIds={assignedBotIds(server)}
        assignmentsReady={assignmentsReady && !agentsSave.pending}
        oauthPending={oauthPending === server.id}
        toggling={togglingId === server.id}
        account={account}
        onOpen={() => openServer(server)}
        onEdit={() => startEditing(server)}
        onSignIn={() => void connectOAuth(server)}
        onTest={() => void testServer(server)}
        onDisconnect={() => void disconnectOAuth(server)}
        onDelete={() => askDelete(server)}
        onBotsChange={(next) => setServerBots(server, next)}
        onToggle={(enabled) => void setServerEnabled(server, enabled)}
        onAddAccount={
          mcpServerTakesAccounts(server, actingSpaceId)
            ? () => startAddingAccount(server)
            : undefined
        }
      />
    );
  }

  const table =
    servers.length === 0 && excluded.length === 0 ? (
      serversQuery.isPending ? (
        <div aria-hidden="true" className="h-40 animate-pulse rounded-xl bg-muted/50" />
      ) : (
        <div className="flex flex-col items-center rounded-2xl border border-dashed border-border px-6 py-12 text-center">
          <span className="grid size-11 place-items-center rounded-xl bg-muted text-muted-foreground">
            <Server aria-hidden="true" className="size-5" />
          </span>
          <h3 className="mt-4 text-body-lg font-medium text-foreground">
            <Trans>No MCP servers yet.</Trans>
          </h3>
          <p className="mt-1 max-w-sm text-body text-muted-foreground">
            <Trans>Connect a server by URL and choose which agents can use its tools.</Trans>
          </p>
        </div>
      )
    ) : (
      <div className="overflow-hidden rounded-xl border border-border">
        <div
          aria-hidden="true"
          className={`hidden border-b border-border bg-muted/40 px-4 py-2 text-caption font-medium text-muted-foreground lg:grid ${ROW_GRID}`}
        >
          <span>
            <Trans>Name</Trans>
          </span>
          <span>
            <Trans>Status</Trans>
          </span>
          <span>
            <Trans>Tools</Trans>
          </span>
          <span>
            <Trans>Agents</Trans>
          </span>
          <span>
            <Trans>Last checked</Trans>
          </span>
          <span className="text-end">
            <Trans>Actions</Trans>
          </span>
        </div>
        <ul className="divide-y divide-border">
          {topLevel.flatMap((server) => [
            renderRow(server, false),
            ...accountsOf(server).map((account) => renderRow(account, true)),
          ])}
        </ul>
        {excluded.length ? (
          <div className="border-t border-border">
            <h3 className="px-4 pt-3 text-label font-medium text-muted-foreground">
              <Trans>Organization</Trans>
            </h3>
            <ul className="divide-y divide-border">
              {excluded.map((item) => (
                <li key={item.id} className="flex items-center gap-3 px-4 py-3">
                  <Server aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate text-body font-medium">{item.name}</span>
                  {spacePicker(item)}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    );

  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        <DialogContent
          showCloseButton={false}
          className="flex max-h-[calc(100%-2rem)] w-[1040px] max-w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-[1040px]"
        >
          <DialogHeader className="flex-row items-center gap-2 border-b border-border px-4 py-4 sm:px-6">
            {onBack ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="-ms-2 text-muted-foreground"
                aria-label={t`Back to integrations`}
                onClick={onBack}
              >
                <ArrowLeft aria-hidden="true" className="rtl:rotate-180" />
                {/* Icon only on phones, so the title keeps its room; the aria-label names it. */}
                <span className="max-sm:sr-only">
                  <Trans>Back</Trans>
                </span>
              </Button>
            ) : null}
            <DialogTitle className="min-w-0 flex-1 truncate text-heading2 text-foreground">
              <Trans>MCP servers</Trans>
            </DialogTitle>
            <Button type="button" size="sm" aria-label={t`Add server`} onClick={openAddForm}>
              <Plus aria-hidden="true" />
              <span className="max-sm:sr-only">
                <Trans>Add server</Trans>
              </span>
            </Button>
            <DialogClose
              render={<Button variant="ghost" size="icon-sm" aria-label={t`Close MCP servers`} />}
            >
              <X />
            </DialogClose>
          </DialogHeader>
          {shownError && !sheetOpen ? (
            <div className="mx-4 mt-5 rounded-xl border border-destructive/40 bg-destructive/10 p-3 sm:mx-6">
              <ErrorNotice error={shownError} />
            </div>
          ) : null}
          <div className="rk-scroll min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
            {table}
          </div>
          <McpSignInWaiting className="m-4 mt-0" /* Krypton fork hook */ />
          {sheetOpen ? (
            <Sheet
              open
              onOpenChange={(open) => {
                if (!open && !saving) closeSheet();
              }}
            >
              <SheetContent
                side="right"
                data-testid="mcp-server-sheet"
                className="w-full gap-0 p-0 sm:max-w-xl"
              >
                <SheetHeader className="border-b border-border px-5 py-4">
                  <SheetTitle className="truncate pe-8 text-heading3 font-semibold">
                    {accountOf ? (
                      accountOf.name
                    ) : sheetServer ? (
                      sheetServer.name
                    ) : (
                      <Trans>Add server</Trans>
                    )}
                  </SheetTitle>
                  <SheetDescription className="sr-only">
                    {sheetServer ? (
                      <Trans>Status, agents and settings of this MCP server.</Trans>
                    ) : (
                      <Trans>Connect an MCP server by URL.</Trans>
                    )}
                  </SheetDescription>
                </SheetHeader>
                <div className="rk-scroll flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-5">
                  {shownError ? (
                    <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-3">
                      <ErrorNotice error={shownError} />
                    </div>
                  ) : null}
                  {accountOf ? (
                    <McpServerAccountForm
                      server={accountOf}
                      draft={accountDraft}
                      setDraft={setAccountDraft}
                      saving={saving}
                      onBack={resetForm}
                      onSave={() => void saveAccount(accountOf)}
                    />
                  ) : null}
                  {sheetServer && !accountOf ? statusPanel(sheetServer) : null}
                  {accountOf || sheetServer?.managed || (sheetServer && !manageable(sheetServer)) ? null : (
                    <div>
                      {sheetServer ? (
                        <h3 className="mb-3 text-body-sm font-medium text-foreground">
                          <Trans>Settings</Trans>
                        </h3>
                      ) : null}
                      <FieldGroup className="gap-4">
                        {adding && startAdding?.catalog?.auth?.note ? (
                          <Notice tone="warning">{startAdding.catalog.auth.note}</Notice>
                        ) : null}
                        <Field>
                          <FieldLabel htmlFor="mcp-name">
                            <Trans>Server name</Trans>
                          </FieldLabel>
                          <Input
                            id="mcp-name"
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            placeholder="e.g. Mobbin"
                          />
                        </Field>
                        {!editing && organizationName ? (
                          <Field>
                            <FieldLabel htmlFor="mcp-owner">
                              <Trans>Available to</Trans>
                            </FieldLabel>
                            <OptionSelect
                              id="mcp-owner"
                              value={shareWithOrganization ? "organization" : "me"}
                              onValueChange={(owner) =>
                                setShareWithOrganization(owner === "organization")
                              }
                              options={[
                                { value: "me", label: t`Just me` },
                                { value: "organization", label: organizationName },
                              ]}
                            />
                          </Field>
                        ) : null}
                        <Tabs
                          value={transport}
                          onValueChange={(value) => setTransport(value as McpTransport)}
                        >
                          <TabsList className="w-full">
                            <TabsTrigger value="streamable_http">HTTP</TabsTrigger>
                            <TabsTrigger value="sse">SSE</TabsTrigger>
                            {stdioEnabled || editing?.transport === "stdio" ? (
                              <TabsTrigger value="stdio">STDIO</TabsTrigger>
                            ) : null}
                          </TabsList>
                        </Tabs>
                        {transport === "stdio" ? (
                          <>
                            <Field>
                              <FieldLabel htmlFor="mcp-command">
                                <Trans>Command</Trans>
                              </FieldLabel>
                              <Input
                                id="mcp-command"
                                value={command}
                                onChange={(e) => setCommand(e.target.value)}
                                placeholder="/opt/mcp-server"
                              />
                            </Field>
                            <Field>
                              <FieldLabel htmlFor="mcp-args">
                                <Trans>Arguments</Trans>
                              </FieldLabel>
                              <Input
                                id="mcp-args"
                                value={args}
                                onChange={(e) => setArgs(e.target.value)}
                                placeholder={editing?.hasArgs ? t`Stored encrypted` : "--stdio"}
                              />
                            </Field>
                          </>
                        ) : (
                          <Field>
                            <FieldLabel htmlFor="mcp-endpoint">
                              <Trans>Server URL</Trans>
                            </FieldLabel>
                            <Input
                              id="mcp-endpoint"
                              type="url"
                              autoComplete="off"
                              value={endpoint}
                              onChange={(e) => setEndpoint(e.target.value)}
                              placeholder="https://api.mobbin.com/mcp"
                            />
                          </Field>
                        )}
                        <Disclosure
                          open={advancedOpen}
                          onOpenChange={setAdvancedOpen}
                          className="group rounded-xl border border-border"
                          summary={<Trans>Advanced</Trans>}
                          summaryClassName="w-full flex items-center justify-between px-3 py-2.5 text-body text-foreground"
                        >
                          <div className="space-y-4 border-t border-border p-3">
                            <Field>
                              <FieldLabel htmlFor="mcp-secret">
                                <Trans>Access token (optional)</Trans>
                              </FieldLabel>
                              <Input
                                id="mcp-secret"
                                type="password"
                                autoComplete="new-password"
                                value={secret}
                                onChange={(e) => setSecret(e.target.value)}
                                placeholder={t`Stored encrypted`}
                              />
                            </Field>
                            {transport === "stdio" ? (
                              <Field>
                                <FieldTitle>
                                  <Trans>Environment variables</Trans>
                                </FieldTitle>
                                {envRows.map((row) => (
                                  <Field
                                    key={row.id}
                                    orientation="horizontal"
                                    data-invalid={duplicateNames.has(row.name) || undefined}
                                    className="grid grid-cols-[.7fr_1fr_auto_auto] items-start gap-2"
                                  >
                                    <Input
                                      aria-label={t`Name`}
                                      aria-invalid={duplicateNames.has(row.name) || undefined}
                                      aria-describedby={
                                        duplicateNames.has(row.name)
                                          ? `mcp-env-error-${row.id}`
                                          : undefined
                                      }
                                      autoComplete="off"
                                      className={row.file ? "col-span-2" : undefined}
                                      value={row.name}
                                      onChange={(e) =>
                                        updateEnvRow(row.id, {
                                          name: envName(e.target.value),
                                        })
                                      }
                                      placeholder="API_KEY"
                                    />
                                    {row.file ? null : (
                                      <Input
                                        aria-label={t`Value`}
                                        type={row.value.includes("{{oauth.") ? "text" : "password"}
                                        autoComplete={
                                          row.value.includes("{{oauth.") ? "off" : "new-password"
                                        }
                                        value={row.value}
                                        onChange={(e) =>
                                          updateEnvRow(row.id, {
                                            value: e.target.value,
                                          })
                                        }
                                        placeholder={t`Stored encrypted`}
                                      />
                                    )}
                                    <Toggle
                                      variant="outline"
                                      size="sm"
                                      pressed={row.file}
                                      onPressedChange={(file) => updateEnvRow(row.id, { file })}
                                    >
                                      <Trans>File</Trans>
                                    </Toggle>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="icon-sm"
                                      aria-label={t`Remove`}
                                      onClick={() =>
                                        setEnvRows((rows) =>
                                          rows.length > 1
                                            ? rows.filter((item) => item.id !== row.id)
                                            : [emptyEnvRow()],
                                        )
                                      }
                                    >
                                      <X />
                                    </Button>
                                    {row.file ? (
                                      <Textarea
                                        aria-label={t`Value`}
                                        autoComplete="off"
                                        spellCheck={false}
                                        className="col-span-full min-h-24 font-mono text-label"
                                        value={row.value}
                                        onChange={(e) =>
                                          updateEnvRow(row.id, {
                                            value: e.target.value,
                                          })
                                        }
                                      />
                                    ) : null}
                                    {duplicateNames.has(row.name) ? (
                                      <FieldError
                                        id={`mcp-env-error-${row.id}`}
                                        className="col-span-full"
                                      >
                                        <Trans>Each name can be used once.</Trans>
                                      </FieldError>
                                    ) : null}
                                  </Field>
                                ))}
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="xs"
                                  className="self-start"
                                  onClick={() => setEnvRows((rows) => [...rows, emptyEnvRow()])}
                                >
                                  <Trans>Add</Trans>
                                </Button>
                                {oauthClientId.trim() ? (
                                  <p className="text-label text-muted-foreground">
                                    <Trans>Use {oauthEnvReference} for the access token.</Trans>
                                  </p>
                                ) : null}
                              </Field>
                            ) : (
                              <div className="grid grid-cols-[.7fr_1fr] gap-2">
                                <Input
                                  aria-label={t`Header name`}
                                  value={headerName}
                                  onChange={(e) => setHeaderName(e.target.value)}
                                />
                                <Input
                                  aria-label={t`Header value`}
                                  type="password"
                                  autoComplete="new-password"
                                  value={headerValue}
                                  onChange={(e) => setHeaderValue(e.target.value)}
                                  placeholder={t`Optional header value`}
                                />
                              </div>
                            )}
                            {/* Krypton fork: upstream shows the redirect URI before a client ID is typed, plus an issuer link. */}
                            <McpRedirectUriField
                              id="mcp-oauth-redirect-uri"
                              value={editing?.oauthRedirectUri ?? mcpOAuthRedirectUri()}
                            />
                            <McpOAuthClientLinks
                              hint={mcpOAuthIssuerHint(
                                editing?.oauthAuthorizationServer ?? oauthAuthorizationServer,
                              )}
                            />
                            <Field>
                              <FieldLabel htmlFor="mcp-oauth-client-id">
                                <Trans>OAuth client ID (optional)</Trans>
                              </FieldLabel>
                              <Input
                                ref={oauthClientIdInput}
                                id="mcp-oauth-client-id"
                                autoComplete="off"
                                value={oauthClientId}
                                onChange={(e) => setOauthClientId(e.target.value)}
                              />
                            </Field>
                            <Field>
                              <FieldLabel htmlFor="mcp-oauth-client-secret">
                                <Trans>OAuth client secret (optional)</Trans>
                              </FieldLabel>
                              <Input
                                id="mcp-oauth-client-secret"
                                type="password"
                                autoComplete="new-password"
                                value={oauthClientSecret}
                                onChange={(e) => setOauthClientSecret(e.target.value)}
                                placeholder={t`Stored encrypted`}
                              />
                            </Field>
                            {oauthClientId.trim() ? (
                              <>
                                {transport === "stdio" ? (
                                  <Field>
                                    <FieldLabel htmlFor="mcp-oauth-authorization-server">
                                      <Trans>Authorization server</Trans>
                                    </FieldLabel>
                                    <Input
                                      id="mcp-oauth-authorization-server"
                                      type="url"
                                      autoComplete="off"
                                      value={oauthAuthorizationServer}
                                      onChange={(e) => setOauthAuthorizationServer(e.target.value)}
                                      placeholder="https://accounts.google.com"
                                    />
                                  </Field>
                                ) : null}
                                <Field>
                                  <FieldLabel htmlFor="mcp-oauth-scope">
                                    <Trans>Scopes (optional)</Trans>
                                  </FieldLabel>
                                  <Input
                                    id="mcp-oauth-scope"
                                    autoComplete="off"
                                    value={oauthScope}
                                    onChange={(e) => setOauthScope(e.target.value)}
                                    placeholder="openid email"
                                  />
                                </Field>
                                <Field>
                                  <FieldLabel htmlFor="mcp-oauth-params">
                                    <Trans>Authorization parameters (optional)</Trans>
                                  </FieldLabel>
                                  <Input
                                    id="mcp-oauth-params"
                                    autoComplete="off"
                                    value={oauthParams}
                                    onChange={(e) => setOauthParams(e.target.value)}
                                    placeholder="access_type=offline&prompt=consent"
                                  />
                                </Field>
                              </>
                            ) : null}
                            <Field orientation="horizontal">
                              <Checkbox
                                id="mcp-verbatim-results"
                                checked={verbatimResults}
                                onCheckedChange={(checked) => setVerbatimResults(checked === true)}
                              />
                              <FieldLabel htmlFor="mcp-verbatim-results">
                                <Trans>Keep tool results whole</Trans>
                              </FieldLabel>
                            </Field>
                          </div>
                        </Disclosure>
                        {bots.length > 0 && !editing && !shareWithOrganization ? (
                          <Field>
                            <FieldLabel htmlFor="mcp-agents">
                              <Trans>Agents</Trans>
                            </FieldLabel>
                            <BotMultiSelect
                              id="mcp-agents"
                              bots={bots}
                              value={accessBotIds(formAccess, bots)}
                              onChange={(next) => setFormAccess(botIdsAccess(next, bots))}
                              disabled={!assignmentsReady}
                              label={t`Agents that can use this server`}
                            />
                          </Field>
                        ) : null}
                        {!editing && !shareWithOrganization && actingSpaceId && spaces.length > 1 ? (
                          <AvailabilityPicker
                            spaces={spaces}
                            saving={saving}
                            requiredSpaceId={actingSpaceId}
                            availability={{
                              allSpaces: !spaceIds,
                              spaceIds: spaceIds ?? [actingSpaceId],
                            }}
                            save={(next) => setSpaceIds(next.allSpaces ? undefined : next.spaceIds)}
                          />
                        ) : null}
                      </FieldGroup>
                      <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                        <Button type="button" variant="outline" disabled={saving} onClick={closeSheet}>
                          <Trans>Cancel</Trans>
                        </Button>
                        <Button
                          type="button"
                          disabled={
                            saving ||
                            (transport === "stdio" && duplicateNames.size > 0) ||
                            (editing !== null &&
                              !mcpHeaderEditValid(editing.headerKeys, headerName, headerValue))
                          }
                          onClick={() => void saveServer()}
                        >
                          {editing ? (
                            saving ? (
                              <Trans>Saving…</Trans>
                            ) : (
                              <Trans>Save</Trans>
                            )
                          ) : saving ? (
                            <Trans>Adding…</Trans>
                          ) : (
                            <Trans>Add server</Trans>
                          )}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              </SheetContent>
            </Sheet>
          ) : null}
        </DialogContent>
      </Dialog>
      {deleting ? (
        <ConfirmDialog
          onCancel={() => setDeleting(null)}
          title={
            reachesOtherSpaces(deleting.availability, spaceCount) ? (
              <Trans>Remove from every space?</Trans>
            ) : (
              t`Delete ${deleting.name}?`
            )
          }
          busy={removeServer.pending}
          error={
            removeServer.error
              ? errorDetails(removeServer.error, t`Could not delete MCP server`).message
              : null
          }
          onConfirm={() => removeServer.run(deleting.id)}
          confirmLabel={<Trans>Delete</Trans>}
        />
      ) : null}
    </>
  );
}

function McpServerTools({ server }: { server: McpServer }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const probe = server.health.status === "ok" && Boolean(server.health.toolCount);
  const read = queries.mcp.servers.tools.queryOptions({ input: { id: server.id } });
  const tools = useQuery({
    ...read,
    queryKey: [...read.queryKey, server.revision],
    enabled: probe,
    staleTime: 0,
    // A failure is the server's own, and asking again would launch it a second time.
    retry: false,
  });
  const [draft, setDraft] = useState<McpToolDraft>();
  const access = mcpToolAccess(server, probe ? (tools.data ?? []) : [], draft);
  const save = useSave({
    save: (_: undefined, rpc) => rpc.mcp.servers.organizationTools(access.request),
    stale: [queries.mcp.servers.list.key()],
    onSaved: () => setDraft(undefined),
    failed: t`Could not save tool access`,
    onFailed: () => queryClient.invalidateQueries({ queryKey: queries.mcp.servers.list.key() }),
  });
  if (draft !== undefined)
    return (
      <div className="space-y-3">
        {access.stale && !save.pending ? (
          <Notice tone="warning">
            <Trans>This server changed. Cancel to review the latest tool access.</Trans>
          </Notice>
        ) : null}
        <Field orientation="horizontal">
          <Checkbox
            id="organization-all-tools"
            checked={draft.all}
            disabled={save.pending || access.stale}
            onCheckedChange={(all) => setDraft(access.setAll(all))}
          />
          <FieldLabel htmlFor="organization-all-tools">
            <Trans>Allow all current and future tools</Trans>
          </FieldLabel>
        </Field>
        {!draft.all &&
          access.choices.map(({ name, label, checked }, index) => (
            <Field key={name} orientation="horizontal">
              <Checkbox
                id={`organization-tool-${index}`}
                checked={checked}
                disabled={save.pending || access.stale}
                onCheckedChange={() => setDraft(access.toggle(name))}
              />
              <FieldLabel htmlFor={`organization-tool-${index}`}>{label}</FieldLabel>
            </Field>
          ))}
        <FormActions>
          <Button variant="secondary" disabled={save.pending} onClick={() => setDraft(undefined)}>
            <Trans>Cancel</Trans>
          </Button>
          <Button disabled={save.pending || access.stale} onClick={() => save.run(undefined)}>
            <Trans>Save organization access</Trans>
          </Button>
        </FormActions>
      </div>
    );
  return (
    <>
      {server.organizationTools !== undefined ? (
        <Button variant="secondary" size="sm" onClick={() => setDraft(access.edit)}>
          <Trans>Edit organization access</Trans>
        </Button>
      ) : null}
      {probe && tools.isError ? (
        <Notice tone="error">{errorText(tools.error, t`Could not load permissions`)}</Notice>
      ) : probe && !tools.data ? (
        <Spinner aria-label={t`Loading tool permissions…`} className="text-muted-foreground" />
      ) : !tools.data?.length && server.organizationTools === undefined ? (
        <Empty>
          <EmptyDescription>
            <Trans>No configurable tools.</Trans>
          </EmptyDescription>
        </Empty>
      ) : access.personal.length ? (
        <ToolPermissions tools={access.personal} slug={server.slug} compact />
      ) : null}
    </>
  );
}
