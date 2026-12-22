// Modified for the Krypton fork, October 2026: sign-in right after connecting and a connection
// check when the sign-in returns.

import type { McpServer, PluginPart } from "@krypton/contracts";
import {
  MCP_OAUTH_CLIENT_REQUIRED,
  mcpServerConnection,
  mcpServerNeedsSignIn,
  PluginPreviewSchema,
} from "@krypton/contracts";
import {
  canShareWithOrganization,
  catalogItemKey,
  connectCatalogItem,
  connectionSharingOrganization,
  errorCode,
  installedPluginParts,
  isCatalogItemConnected,
  isLocalProgramSource,
  pluginInstallIsReadOnly,
  pluginInstallScope,
  selectPluginInstall,
} from "@krypton/core";
import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import {
  Redirect,
  useFocusEffect,
  useIsFocused,
  useLocalSearchParams,
  useRouter,
} from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { McpOAuthClientSetup } from "../../components/integrations/mcp-oauth-client-setup";
import { PluginIcon } from "../../components/integrations/plugin-icon";
import { SkillSymbol } from "../../components/integrations/skill-symbol";
import { NativeActionButton } from "../../components/native/native-action-button";
import { NativeSymbol } from "../../components/native/native-symbol";
import { AccountControls, AddAccountForm } from "../../components/plugin-accounts"; // Krypton fork hook
import { SettingsGroup, SettingsSwitch } from "../../components/settings/settings-group";
import {
  reachesOtherSpaces,
  SpaceAvailabilityPicker,
  useOwnSpaces,
} from "../../components/settings/space-availability";
import { LoadFailure } from "../../components/ui/load-failure";
import { LoadingIndicator } from "../../components/ui/loading-indicator";
import { useLiveStream } from "../../lib/api/roster-signals";
import { errorText } from "../../lib/api/user-error";
import { captureSessionScope } from "../../lib/api/verified-scope";
import { mobileTokens } from "../../lib/appearance/appearance";
import { loadLastBotId } from "../../lib/inbox/last-bot";
import { inAppConnectionDeps, signInMcp } from "../../lib/integration-sign-in"; // Krypton fork hook
import type { PluginParams } from "../../lib/integrations/plugin-marketplace";
import { sourceHref } from "../../lib/integrations/plugin-marketplace";
import { useSideInsets } from "../../lib/layout/side-insets";
import { native, useThemedStyles } from "../../lib/native/native";
import { useScreenHeader } from "../../lib/navigation/screen-header";
import { useAppForeground } from "../../lib/platform/app-foreground";
import { openExternalUrl } from "../../lib/platform/open-url";
import { accountName, canAddAccount, nextAccountLabel } from "../../lib/plugin-accounts"; // Krypton fork hook
import type { SaveSend } from "../../lib/query/query";
import { queryClient, rpcQuery, useSave } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { activeOrganization, useOrganizations } from "../../lib/spaces/organizations";

const SKILLS_SHOWN = 5;

/** A link without a plugin (an old link, a restored route) lands on Integrations instead. */
export default function PluginRoute() {
  const { source, installedSource, name } = useLocalSearchParams<PluginParams>();
  return source && installedSource && name ? <PluginScreen /> : <Redirect href="/integrations" />;
}

function PluginScreen() {
  const params = useLocalSearchParams<PluginParams>();
  const router = useRouter();
  const sideInsets = useSideInsets();
  const styles = useThemedStyles(createStyles);
  const { t } = useLingui();
  useLiveStream(useIsFocused());
  const [lastBotId, setLastBotId] = useState<string | null>(null);
  const organization = activeOrganization(useOrganizations().data);
  const canShare = canShareWithOrganization(organization);
  const [forOrganization, setForOrganization] = useState(false);
  const organizationScope = pluginInstallScope(
    params.organization === "1" ? true : undefined,
    canShare,
    forOrganization,
  );
  const [allSkills, setAllSkills] = useState(false);
  const [noAuth, setNoAuth] = useState(new Set<string>());
  // Sign-in right after connecting; a connection check once the sign-in returns from the browser.
  const signInNext = useRef(false);
  const checkOnReturn = useRef(false);
  const foreground = useAppForeground();
  // Krypton fork hook: another account of the same connector, signed in right after it is added.
  const [addingAccount, setAddingAccount] = useState(false);
  const signInServerId = useRef<string | null>(null);
  const [editingOAuthId, setEditingOAuthId] = useState<string | null>(null);

  const connectAttempt = useRef<AbortController | null>(null);
  useFocusEffect(
    useCallback(() => {
      void loadLastBotId()
        .catch(() => "")
        .then(setLastBotId);
      // Leaving the screen stops a connection still waiting on the browser.
      return () => connectAttempt.current?.abort();
    }, []),
  );
  const botId = lastBotId ?? "";

  const organizationName = connectionSharingOrganization(
    activeOrganization(useOrganizations().data),
  );
  const managed = Boolean(params.managedConnectorId && params.managedSlug);
  const installsRead = rpcQuery("capabilities/list");
  const serversRead = rpcQuery("mcp/servers/list");
  const catalogRead = rpcQuery("connections/catalog");
  const connectionsRead = rpcQuery("connections/list");
  const assignmentsRead = rpcQuery("mcp/assignments/list", { botId });
  // Sign-in finishes in the browser, so coming back is the moment to look again.
  const installsQuery = useScreenQuery(installsRead);
  const serversQuery = useScreenQuery(serversRead);
  const catalogQuery = useScreenQuery(catalogRead, { enabled: managed });
  const connectionsQuery = useScreenQuery(connectionsRead, { enabled: managed });
  const assignmentsQuery = useScreenQuery(assignmentsRead, { enabled: Boolean(botId) });
  const reads = [installsRead, serversRead, catalogRead, connectionsRead, assignmentsRead].map(
    (read) => read.queryKey,
  );

  const installs = installsQuery.data ?? [];
  const allServers = serversQuery.data ?? [];
  const connections = connectionsQuery.data ?? [];
  const managedApp =
    catalogQuery.data?.find(
      (item) => item.connectorId === params.managedConnectorId && item.slug === params.managedSlug,
    ) ?? null;
  const assigned = new Set(assignmentsQuery.data?.map((row) => row.serverId));
  const loaded =
    Boolean(installsQuery.data && serversQuery.data) &&
    (!managed || Boolean(catalogQuery.data && connectionsQuery.data)) &&
    lastBotId !== null &&
    // Without its assignments a bot is offered every connector.
    (!botId || !assignmentsQuery.isPending);
  const loadFailure =
    installsQuery.error ?? serversQuery.error ?? catalogQuery.error ?? connectionsQuery.error;

  // A pasted URL can differ from the normalized source the install is saved under.
  const savedAs = (source: string | undefined) =>
    selectPluginInstall(installs, [source], params.installId, organizationScope);
  const previewRead = rpcQuery("capabilities/pluginPreview", { source: params.source });
  const previewQuery = useQuery(
    {
      ...previewRead,
      enabled: loaded && !savedAs(params.installedSource),
      // The plugin's publisher can change it at any time, so every visit reads it again.
      staleTime: 0,
    },
    queryClient,
  );
  const preview = previewQuery.data ?? null;
  const previewLoading = previewQuery.isLoading;
  const install =
    savedAs(params.installedSource) ?? (preview ? savedAs(preview.installedSource) : undefined);
  const readOnly = pluginInstallIsReadOnly(install, organizationScope, canShare);
  const parts = install ? installedPluginParts(install.config) : [];
  const servers =
    install && parts.includes("connector")
      ? allServers.filter((server) => server.installId === install.id)
      : [];
  const installed = Boolean(install);
  const spaceCount = useOwnSpaces().length;
  const everywhere =
    Boolean(install?.organization) || reachesOtherSpaces(install?.availability, spaceCount);

  const change = useSave({
    save: (
      action: { key: string; failure: string; act: (send: SaveSend) => Promise<unknown> },
      send,
    ) => action.act(send),
    stale: reads,
  });
  const pending = change.pending ? (change.input?.key ?? null) : null;
  const error = change.error
    ? errorText(change.error, change.input?.failure)
    : !installed && previewQuery.error
      ? errorText(previewQuery.error, t`Could not preview plugin`)
      : loadFailure
        ? errorText(loadFailure, t`Could not load plugin`)
        : null;
  const run = (key: string, act: (send: SaveSend) => Promise<unknown>, failure: string) =>
    change.run({ key, failure, act });

  /** Tests the signed-in connectors once, so the page shows whether they work. */
  async function checkSignedIn(
    send: SaveSend,
    rows: { installRows: typeof installs; serverRows: McpServer[] },
  ) {
    checkOnReturn.current = false;
    const own = rows.installRows.find(
      (row) => row.kind === "plugin" && row.source === params.installedSource,
    );
    const due = rows.serverRows.filter(
      (server) =>
        server.installId === own?.id &&
        server.oauthStatus === "connected" &&
        server.health.status !== "ok",
    );
    await Promise.all(due.map((server) => send("mcp/servers/test", { id: server.id })));
  }
  const checking = pending === "check";
  // Krypton fork hook: the sign-in finishes in the browser, so coming back is when to check it.
  useEffect(() => {
    if (!foreground || !loaded || !checkOnReturn.current) return;
    void Promise.all([installsQuery.refetch(), serversQuery.refetch()])
      .then(([installRows, serverRows]) => {
        if (installRows.data && serverRows.data)
          run(
            "check",
            (send) =>
              checkSignedIn(send, { installRows: installRows.data, serverRows: serverRows.data }),
            t`Could not check the connection`,
          );
      })
      .catch(() => undefined);
  }, [foreground]);

  /** The first part installs the plugin; later changes keep its pinned version. */
  const setParts = (key: string, next: PluginPart[], failure: string) =>
    run(
      key,
      async (send) => {
        if (install) await send("capabilities/pluginParts", { id: install.id, parts: next });
        else if (preview)
          await send("capabilities/install", {
            kind: "plugin",
            name: preview.name,
            source: preview.pinnedSource ?? params.source,
            pluginDigest: preview.digest,
            ...(organizationScope ? { organization: true } : {}),
            config: {},
            pluginParts: next,
          });
      },
      failure,
    );
  const toggle = (part: PluginPart, on: boolean) =>
    on
      ? [...parts.filter((value) => value !== part), part]
      : parts.filter((value) => value !== part);

  const confirmRemove = (title: string, onConfirm: () => void) =>
    Alert.alert(everywhere ? t`Remove from every space?` : title, undefined, [
      { text: t`Cancel`, style: "cancel" },
      { text: t`Remove`, style: "destructive", onPress: onConfirm },
    ]);

  const connectManaged = () =>
    managedApp &&
    run(
      "header",
      async (send) => {
        connectAttempt.current?.abort();
        const controller = new AbortController();
        connectAttempt.current = controller;
        const result = await connectCatalogItem(managedApp, connections, {
          ...inAppConnectionDeps(), // Krypton fork hook: returns to the app's in-app sign-in
          complete: (input) => send("connections/complete", input),
          signal: controller.signal,
          isCurrent: captureSessionScope(),
        }).finally(() => {
          if (connectAttempt.current === controller) connectAttempt.current = null;
        });
        if (result.status === "aborted") return;
        if (result.status === "pending")
          Alert.alert(
            t`Connection pending`,
            t`Finish connecting in the browser, then refresh this page.`,
          );
        else if (botId)
          void send("onboarding/appConnected", {
            botId,
            provider: managedApp.slug,
            connectorId: managedApp.connectorId,
          }).catch(() => undefined);
      },
      t`Could not connect`,
    );

  const signIn = (server: McpServer) =>
    run(
      server.id,
      async (send) => {
        try {
          // Krypton fork hook: in the app's in-app sign-in when the server can, else the system
          // browser as before (the API always uses its registered web callback).
          checkOnReturn.current = true;
          const started = await signInMcp(server.id);
          if (started === "opened") return;
          if (started === "authorization_not_requested")
            setNoAuth((current) => new Set([...current, server.id]));
          if (started === "connected") {
            const [installRows, serverRows] = await Promise.all([
              installsQuery.refetch(),
              serversQuery.refetch(),
            ]);
            if (installRows.data && serverRows.data)
              await checkSignedIn(send, {
                installRows: installRows.data,
                serverRows: serverRows.data,
              });
            else checkOnReturn.current = false;
          } else checkOnReturn.current = false;
        } catch (err) {
          if (errorCode(err) === MCP_OAUTH_CLIENT_REQUIRED && server.manageable !== false) {
            checkOnReturn.current = false;
            setEditingOAuthId(server.id);
            return;
          }
          throw err;
        }
      },
      t`Could not sign in`,
    );

  // Krypton fork hook: each account is its own server row with its own sign-in or key.
  const addAccount = (label: string, headers: Record<string, string> | undefined) =>
    run(
      "add-account",
      async (send) => {
        const created = await send("mcp/servers/addAccount", {
          id: servers[0]!.id,
          label,
          ...(headers ? { headers } : {}),
        });
        setAddingAccount(false);
        if (!headers) signInServerId.current = created.id;
      },
      t`Could not add the account`,
    );
  const renameAccount = (server: McpServer, label: string) =>
    new Promise<boolean>((resolve) => {
      // run() skips while another save is in flight; answer now instead of never.
      if (change.pending) return resolve(false);
      run(
        server.id,
        async (send) => {
          try {
            await send("mcp/servers/renameAccount", { id: server.id, label });
            resolve(true);
          } catch (reason) {
            resolve(false);
            throw reason;
          }
        },
        t`Could not rename the account`,
      );
    });
  const removeAccount = (server: McpServer) =>
    run(
      server.id,
      (send) => send("mcp/servers/remove", { id: server.id }),
      t`Could not remove the account`,
    );

  const enable = (server: McpServer) =>
    run(
      server.id,
      (send) => send("mcp/assignments/approve", { botId, serverId: server.id }),
      t`Could not enable tools`,
    );

  const busy = Boolean(pending);
  const parsed = install ? PluginPreviewSchema.safeParse(install.config) : null;
  const detail = parsed?.success ? parsed.data : preview;
  // An ignored manifest field loses nothing, so it isn't reported. A skill left out for repeating
  // a built-in one says why, since the user still has that skill.
  const notAdded = [
    ...(detail?.skipped ?? [])
      .filter((entry) => entry.kind !== "unsupported_field")
      .map((entry) => entry.name),
    ...(detail?.builtinNames ?? []).map((name) => t`${name} (same name as a built-in skill)`),
  ];
  const connectorCount = detail?.mcpServers.length ?? 0;
  // Without a connector there is nothing to connect, so the page adds the skills instead.
  const skillsOnly = params.skillsOnly === "1";
  const skillPack = skillsOnly || (!managed && !connectorCount && Boolean(detail));
  const headerPart: PluginPart = skillPack ? "skills" : "connector";
  const headerOn = parts.includes(headerPart);
  const skillsOn = parts.includes("skills");
  const ready = loaded && Boolean(detail) && (installed || Boolean(preview));
  const managedConnected = managedApp ? isCatalogItemConnected(connections, managedApp) : false;
  const working = pending === "header";
  // Krypton fork: a program on the computer itself has no public source page, so no link.
  const sourceLink = isLocalProgramSource(params.installedSource)
    ? null
    : sourceHref(params.installedSource, detail?.resolvedSha);
  // Krypton fork hook: a plugin that is only a program on the computer itself has nothing to
  // install on the server.
  const localOnly =
    !managed &&
    !connectorCount &&
    !detail?.skills.length &&
    Boolean(detail?.skipped.some((entry) => entry.kind === "mcp_stdio"));
  const action = localOnly
    ? { label: t`Runs on your computer`, onPress: () => undefined, destructive: false }
    : managed
      ? managedConnected || organizationName
        ? {
            label: managedConnected ? t`Manage` : t`Connect`,
            onPress: () =>
              router.navigate({
                pathname: "/integrations",
                params: { app: catalogItemKey(managedApp!) },
              }),
            destructive: false,
          }
        : {
            label: working ? t`Connecting…` : t`Connect`,
            onPress: () => void connectManaged(),
            destructive: false,
          }
      : headerOn
        ? {
            label: working ? t`Removing…` : t`Remove`,
            onPress: () =>
              confirmRemove(t`Remove ${ph({ name: params.name })}?`, () => {
                void setParts("header", toggle(headerPart, false), t`Could not remove plugin`);
              }),
            destructive: true,
          }
        : {
            label: working
              ? skillPack
                ? t`Adding…`
                : t`Connecting…`
              : skillPack
                ? t`Add`
                : t`Connect`,
            onPress: () => {
              signInNext.current = headerPart === "connector";
              void setParts("header", toggle(headerPart, true), t`Could not install plugin`);
            },
            destructive: false,
          };
  const actionDisabled = busy || localOnly || (managed ? !managedApp : !ready);

  // Sign in right after connecting, so one tap gets the app working.
  useEffect(() => {
    const target = signInServerId.current;
    if (target && !pending) {
      const added = servers.find((server) => server.id === target);
      if (added) {
        signInServerId.current = null;
        if (mcpServerNeedsSignIn(added)) void signIn(added);
        return;
      }
    }
    if (!signInNext.current || pending) return;
    if (!servers.length) {
      if (error) signInNext.current = false; // the connect failed: nothing to sign in to
      return;
    }
    signInNext.current = false;
    const next = servers.find((server) => mcpServerNeedsSignIn(server));
    if (next) void signIn(next);
  }, [servers, pending, error]);

  useScreenHeader({
    title: params.name,
    action: readOnly
      ? null
      : {
          label: action.label,
          prominence: action.destructive
            ? "destructive"
            : managedConnected
              ? "secondary"
              : "primary",
          disabled: actionDisabled,
          busy,
          onPress: action.onPress,
        },
  });

  const description = detail?.description || params.description;
  const skills = detail?.skills ?? [];
  const shownSkills = allSkills ? skills : skills.slice(0, SKILLS_SHOWN);
  const severalAccounts = !managed && servers.length > 1; // Krypton fork hook

  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <ScrollView
        style={sideInsets}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
      >
        <View style={styles.hero}>
          <PluginIcon logo={params.logo} name={params.name} site={params.site} size={56} />
          <View style={styles.grow}>
            <Text numberOfLines={2} style={styles.name}>
              {params.name}
            </Text>
            {sourceLink ? (
              <Pressable
                accessibilityRole="link"
                hitSlop={8}
                onPress={() => void openExternalUrl(sourceLink)}
                style={styles.sourceLink}
              >
                <Text style={styles.secondary}>{t`View source`}</Text>
                <NativeSymbol
                  android="open-outline"
                  color={native.secondaryLabel}
                  ios="arrow.up.right"
                  size={12}
                />
              </Pressable>
            ) : null}
          </View>
        </View>

        {description ? <Text style={styles.description}>{description}</Text> : null}
        {!managed && canShare && !params.installId ? (
          <SettingsGroup>
            <SettingsSwitch
              label={t`Install for organization`}
              value={forOrganization}
              onChange={setForOrganization}
              disabled={busy}
            />
          </SettingsGroup>
        ) : null}
        {install?.organization && params.installId ? (
          <Text style={styles.secondary}>{t`Organization`}</Text>
        ) : null}
        {install && !install.organization ? (
          <SpaceAvailabilityPicker
            kind="install"
            id={install.id}
            availability={install.availability}
            stale={reads}
          />
        ) : null}

        {checking ? (
          <View style={styles.checkingRow}>
            <ActivityIndicator color={native.secondaryLabel} />
            <Text style={styles.secondary}>{t`Checking the connection…`}</Text>
          </View>
        ) : null}

        {error && !installed && !preview && !previewLoading && loaded ? (
          <LoadFailure
            message={error}
            // Back to the spinner while it reads again.
            onRetry={() => {
              if (change.error) change.reset();
              void queryClient.resetQueries({ queryKey: previewRead.queryKey });
            }}
          />
        ) : error ? (
          <View style={styles.errorRow}>
            <Text style={styles.error}>{error}</Text>
          </View>
        ) : null}

        {!loaded || previewLoading ? <LoadingIndicator accessibilityLabel={t`Loading…`} /> : null}

        {!skillsOnly && (managed || connectorCount) ? (
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>
                {t`Apps`}{" "}
                <Text style={styles.count}>{managed ? 1 : servers.length || connectorCount}</Text>
              </Text>
              {!managed && install && canAddAccount(servers[0]) && !addingAccount ? (
                <NativeActionButton
                  disabled={busy}
                  fill={false}
                  label={t`Add account`}
                  onPress={() => setAddingAccount(true)}
                  prominence="secondary"
                  size="compact"
                />
              ) : null}
            </View>
            {addingAccount && servers[0] ? (
              <AddAccountForm
                initialLabel={nextAccountLabel(
                  servers.map((server) => accountName(server, detail?.name ?? "")),
                )}
                keyNames={servers[0].headerKeys}
                busy={pending === "add-account"}
                onSubmit={(label, headers) => void addAccount(label, headers)}
                onCancel={() => setAddingAccount(false)}
              />
            ) : null}
            <View style={styles.card}>
              {managed ? (
                <View style={[styles.item, styles.itemRow]}>
                  <ConnectorSymbol />
                  <View style={styles.grow}>
                    <Text numberOfLines={1} style={styles.title}>
                      {params.name}
                    </Text>
                    <Text numberOfLines={1} style={styles.secondary}>
                      {t`Connector`}
                    </Text>
                  </View>
                  {managedConnected ? <ConnectedMark label={t`Connected`} /> : null}
                </View>
              ) : servers.length ? (
                servers.map((server, index) => {
                  const state = mcpServerConnection(server);
                  const manageable = server.manageable !== false;
                  const needsClient = state === "needs_client";
                  const showSetup = manageable && (needsClient || editingOAuthId === server.id);
                  const authorizationServer =
                    server.oauthAuthorizationServer ??
                    detail?.mcpServers.find((entry) => entry.endpoint === server.endpoint)
                      ?.oauthAuthorizationServer ??
                    null;
                  return (
                    <View
                      key={server.id}
                      accessibilityLabel={server.name}
                      style={[styles.item, index > 0 && styles.divider]}
                    >
                      <View style={styles.itemRow}>
                        <ConnectorSymbol />
                        <View style={styles.grow}>
                          <Text numberOfLines={1} style={styles.title}>
                            {accountName(server, detail?.name ?? "")}
                          </Text>
                          <Text numberOfLines={1} style={styles.secondary}>
                            {server.endpoint}
                          </Text>
                        </View>
                        {state === "connected" ? <ConnectedMark label={t`Connected`} /> : null}
                      </View>
                      <View style={styles.itemActions}>
                        {!manageable ||
                        needsClient ||
                        !mcpServerNeedsSignIn(server) ||
                        noAuth.has(server.id) ? null : (
                          <>
                            <NativeActionButton
                              busy={pending === server.id}
                              disabled={busy}
                              fill={false}
                              label={server.oauthStatus === "reconnect" ? t`Reconnect` : t`Sign in`}
                              onPress={() => void signIn(server)}
                              prominence="secondary"
                            />
                            {server.oauthClientId && !showSetup ? (
                              <NativeActionButton
                                disabled={busy}
                                fill={false}
                                label={t`Edit OAuth client`}
                                onPress={() => setEditingOAuthId(server.id)}
                                prominence="secondary"
                              />
                            ) : null}
                          </>
                        )}
                        {botId && !server.organization ? (
                          assigned.has(server.id) ? (
                            <Text style={styles.secondary}>{t`In this bot`}</Text>
                          ) : (
                            <NativeActionButton
                              disabled={busy}
                              fill={false}
                              label={t`Use in this bot`}
                              onPress={() => void enable(server)}
                              prominence="secondary"
                            />
                          )
                        ) : null}
                      </View>
                      {showSetup ? (
                        <McpOAuthClientSetup
                          server={server}
                          authorizationServer={authorizationServer}
                          stale={reads}
                          onDone={() => setEditingOAuthId(null)}
                          onCancel={needsClient ? undefined : () => setEditingOAuthId(null)}
                        />
                      ) : null}
                      {severalAccounts ? (
                        <AccountControls
                          server={server}
                          appName={detail?.name ?? ""}
                          busy={busy}
                          onRename={(label) => renameAccount(server, label)}
                          onRemove={async () => removeAccount(server)}
                        />
                      ) : null}
                    </View>
                  );
                })
              ) : (
                detail?.mcpServers.map((server, index) => (
                  <View
                    key={server.name}
                    style={[styles.item, styles.itemRow, index > 0 && styles.divider]}
                  >
                    <ConnectorSymbol />
                    <View style={styles.grow}>
                      <Text numberOfLines={1} style={styles.title}>
                        {server.name}
                      </Text>
                      <Text numberOfLines={1} style={styles.secondary}>
                        {server.endpoint}
                      </Text>
                    </View>
                  </View>
                ))
              )}
            </View>
          </View>
        ) : null}

        {skills.length ? (
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>
                {t`Skills`} <Text style={styles.count}>{skills.length}</Text>
              </Text>
              {skillPack || readOnly ? null : (
                <NativeActionButton
                  busy={pending === "skills"}
                  disabled={busy || !ready}
                  fill={false}
                  label={skillsOn ? t`Remove skills` : t`Add skills`}
                  onPress={() =>
                    skillsOn
                      ? confirmRemove(t`Remove skills`, () => {
                          void setParts(
                            "skills",
                            toggle("skills", false),
                            t`Could not remove skills`,
                          );
                        })
                      : void setParts("skills", toggle("skills", true), t`Could not add skills`)
                  }
                  prominence={skillsOn ? "destructive" : "secondary"}
                />
              )}
            </View>
            <View style={styles.card}>
              {shownSkills.map((skill, index) => (
                <View
                  key={skill.name}
                  style={[styles.item, styles.itemRow, index > 0 && styles.divider]}
                >
                  <SkillSymbol />
                  <View style={styles.grow}>
                    <Text numberOfLines={1} style={styles.title}>
                      {skill.name}
                    </Text>
                    {skill.description ? (
                      <Text numberOfLines={2} style={styles.secondary}>
                        {skill.description}
                      </Text>
                    ) : null}
                  </View>
                </View>
              ))}
              {skills.length > shownSkills.length ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setAllSkills(true)}
                  style={[styles.item, styles.divider]}
                >
                  <Text style={styles.more}>
                    {t`${ph({ count: skills.length - shownSkills.length })} more`}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        ) : null}

        {localOnly ? (
          <Text style={styles.secondary}>
            {t`This program runs on your own computer, not on the server, so there is nothing to install from here.`}
          </Text>
        ) : null}

        {notAdded.length && !localOnly ? (
          <Text style={styles.secondary}>{t`Not added: ${ph({ list: notAdded.join(", ") })}`}</Text>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function ConnectorSymbol() {
  return (
    <NativeSymbol android="flash-outline" color={native.secondaryLabel} ios="powerplug" size={15} />
  );
}

function ConnectedMark({ label }: { label: string }) {
  return (
    <View accessible accessibilityLabel={label}>
      <NativeSymbol
        ios="checkmark.circle.fill"
        android="checkmark-circle"
        size={16}
        color={mobileTokens().success}
      />
    </View>
  );
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.page },
    content: { padding: 20, gap: 20 },
    hero: { flexDirection: "row", alignItems: "center", gap: 14 },
    grow: { flex: 1, gap: 3, minWidth: 0 },
    name: { color: native.label, fontSize: 22, fontWeight: "600" },
    sourceLink: { flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start" },
    description: { color: native.secondaryLabel, fontSize: 15, lineHeight: 21 },
    section: { gap: 8 },
    sectionTitle: { color: native.label, fontSize: 15, fontWeight: "600", paddingHorizontal: 4 },
    sectionHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    count: { color: native.secondaryLabel, fontWeight: "400" },
    card: { borderRadius: 14, backgroundColor: native.fill, overflow: "hidden" },
    item: { paddingHorizontal: 14, paddingVertical: 12, gap: 10 },
    itemRow: { flexDirection: "row", alignItems: "center", gap: 12 },
    itemActions: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      gap: 8,
      paddingLeft: 27,
    },
    divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: native.separator },
    title: { color: native.label, fontSize: 15, fontWeight: "500" },
    secondary: { color: native.secondaryLabel, fontSize: 13 },
    more: { color: native.label, fontSize: 14, textAlign: "right" },
    errorRow: { gap: 8 },
    checkingRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    error: { color: tokens.destructive, fontSize: 14 },
  });
}
