// Modified for the Krypton fork, October 2026: application identity and runtime namespace; Usage panel moved to components/usage-activity.
// Modified for the Krypton fork, October 2026: set a first password (accounts without one).
// Modified for the Krypton fork, November 2026: Google / Apple linking uses the built-in provider rows; linked ones can be unlinked.

import type {
  AccountChatPreferencesPatch,
  AccountSecurity,
  Bot,
  BotAvatarSet,
  SignInProvider,
} from "@krypton/contracts";
import {
  APP_LOCALE_LABELS,
  accountDisplay,
  displayName,
  localTimezone,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  sameTimeZone,
} from "@krypton/core";
import {
  Button,
  Field,
  FieldError,
  FieldLabel,
  FormActions,
  Input,
  OptionSelect,
  ToggleGroup,
  ToggleGroupItem,
  toast,
} from "@krypton/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { lazy, Suspense, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { AccountAccess, LinkSsoRow } from "../../components/account/AccountAccess";
import { useIdentityConfirmation } from "../../components/account/ConfirmIdentityDialog";
import { PasskeySettings } from "../../components/account/PasskeySettings";
import { ComputerProviderSettings } from "../../components/computers/ComputerProviderSettings";
import {
  ComputersUnavailableHint,
  computersAreUnavailable,
} from "../../components/computers/ComputersUnavailableHint";
import { KryptonDeleteAccountSection } from "../../components/KryptonDeleteAccount"; // Krypton fork hook
import { KryptonLinkedSignIns } from "../../components/krypton-sign-in-methods"; // Krypton fork hook
import { AccountDataSettings } from "../../components/settings/AccountDataSettings";
import {
  SettingsGroup,
  SettingsRow,
  SettingsSwitchRow,
} from "../../components/settings/SettingsRows";
import { TrustedLinkSitesSettings } from "../../components/settings/TrustedLinkSitesSettings";
import { TextSizePicker } from "../../components/TextSizePicker"; // Krypton fork hook
import { addPassword } from "../../lib/auth/account-security";
import { authClient } from "../../lib/auth/auth";
import { fetchAuthCapabilities } from "../../lib/auth/auth-capabilities";
import { usePasskeysSupported } from "../../lib/auth/passkeys";
import { toolActivityPreference } from "../../lib/chat/tool-activity-preference";
import { composerEnterToSendPreference } from "../../lib/composer/composer-enter-to-send-pref";
import { getActiveUiLocale, setUiLocale } from "../../lib/locale/i18n";
import { keepTimezone } from "../../lib/locale/kept-timezone";
import { timezoneOptions } from "../../lib/locale/local-timezone";
import type { UiLocale } from "../../lib/locale/ui-locale";
import { UI_LOCALES } from "../../lib/locale/ui-locale";
import { desktopBridge } from "../../lib/platform/desktop";
import type { BotsSidebarDensity } from "../../lib/preferences/bots-sidebar-density-pref";
import { botsSidebarDensityPreference } from "../../lib/preferences/bots-sidebar-density-pref";
import {
  chatPreferencesQuery,
  deviceChatPreferences,
  useChatPreferences,
} from "../../lib/preferences/chat-preferences";
import type { CollectionsRailVisibility } from "../../lib/preferences/collections-rail-pref";
import { collectionsRailPreference } from "../../lib/preferences/collections-rail-pref";
import { remoteImagesPreference } from "../../lib/preferences/remote-images-preference";
import { useQueryUserId, useSave, useSpaceQueries } from "../../lib/query/query";
import type { RpcClient } from "../../lib/query/rpc";
import { authErrorText } from "../../lib/query/user-error";
import { useOrganizations } from "../../lib/spaces/organizations";
import { getUiTextSize, setUiTextSize, subscribeUiTextSize } from "../../lib/ui-text-size";
import { AvatarPackPicker } from "../shell/bots/avatar-pack-picker";
import { CustomAvatarsOption } from "../shell/bots/custom-avatars-option";
import { AppearancePicker } from "./AppearancePicker";
import { AppIconPicker } from "./AppIconPicker";
import { ServerAdminRow } from "./ServerAdminRow";

export type SettingsGeneralProps = {
  email?: string | null;
  name: string;
  onNameSaved?: () => Promise<void>;
  /** The user's saved IANA timezone, or null before one is set. */
  timezone?: string | null;
  onTimezoneChange?: (timezone: string, client: RpcClient) => Promise<void>;
  /** The icon set new and unpinned bots wear; absent from servers that predate it. */
  botAvatarSet?: BotAvatarSet;
  onBotAvatarSetChange?: (set: BotAvatarSet) => Promise<void>;
  onAccountImported?: () => Promise<void>;
  onImportAgent?: () => void;
  /** Opens a bot's chat, such as the one that makes a set of avatars. */
  onOpenBot?: (bot: Bot) => void;
};

export function GeneralSettingsPanels({
  email,
  name,
  onNameSaved,
  timezone = null,
  onTimezoneChange,
  botAvatarSet,
  onBotAvatarSetChange,
  onAccountImported,
  onImportAgent,
  onOpenBot,
}: SettingsGeneralProps) {
  const { t } = useLingui();
  const account = accountDisplay({ name, email }, t`You`);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const nameSave = useSave({
    save: async (nextName: string) => {
      const result = await authClient.updateUser({ name: nextName }).catch(() => {
        throw new Error(t`Could not update name`);
      });
      if (result.error) throw new Error(authErrorText(result.error, t`Could not update name`));
      // The shell shows the name too, so it refreshes even after this panel is gone.
      void Promise.resolve()
        .then(() => onNameSaved?.())
        .catch(() => undefined);
    },
    onSaved: () => setEditingName(false),
  });
  const namePending = nameSave.pending;
  const nameId = useId();
  const shownNameError = nameSave.error?.message ?? nameError;

  function saveName() {
    const nextName = nameDraft.trim();
    if (namePending || !nextName || nextName.length > 80) return;
    nameSave.reset();
    if (!displayName(nextName, "")) {
      setNameError(t`Could not update name`);
      return;
    }
    setNameError(null);
    // Nothing to save, so close without a request that could only fail.
    if (nextName === (account.label === email ? "" : displayName(name, ""))) {
      setEditingName(false);
      return;
    }
    nameSave.run(nextName);
  }

  const [accountSecurity, setAccountSecurity] = useState<AccountSecurity | null>(null);
  // Remounting AccountAccess reloads sign-in options after a first password is set.
  const [securityVersion, setSecurityVersion] = useState(0);
  const [pendingLocale, setPendingLocale] = useState<UiLocale | null>(null);
  const locale = pendingLocale ?? getActiveUiLocale();
  const localeRequestRef = useRef(0);
  const sidebarDensity = botsSidebarDensityPreference.use();
  const sidebarDensityLabelId = useId();
  const textSize = useSyncExternalStore(
    subscribeUiTextSize,
    getUiTextSize,
    () => "default" as const,
  );
  const textSizeLabelId = useId();
  const collectionsRail = collectionsRailPreference.use();
  const collectionsRailLabelId = useId();
  const showToolActivity = toolActivityPreference.use();
  const enterToSend = composerEnterToSendPreference.use();
  const loadRemoteImages = remoteImagesPreference.use();
  const timezoneId = useId();
  const showPassword = Boolean(accountSecurity && accountSecurity.passwordChangeEnabled !== false);
  const [providers, setProviders] = useState<SignInProvider[]>([]);
  const passkeysSupported = usePasskeysSupported();
  useEffect(() => {
    let active = true;
    void fetchAuthCapabilities()
      .then((value) => {
        if (active) setProviders(value.providers ?? []);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  const unlinkedProviders = accountSecurity?.linkedProviderIds
    ? providers.filter(
        (provider) =>
          provider.id !== "oidc" && !accountSecurity.linkedProviderIds?.includes(provider.id),
      )
    : [];
  const canLinkSso = Boolean(accountSecurity?.sso && !accountSecurity.ssoLinked);
  const queries = useSpaceQueries();
  const queryUserId = useQueryUserId();
  const queryClient = useQueryClient();
  const { organizations } = useOrganizations();
  const meRead = chatPreferencesQuery(queries, queryUserId);
  const { data: me, isLoading: loadingAccount } = useQuery(meRead);
  const chat = useChatPreferences(me?.chatPreferences);
  const chatSave = useSave({
    save: async (chatPreferences: AccountChatPreferencesPatch, client) => {
      const saved = await client.preferences.update({ chatPreferences });
      queryClient.setQueryData(
        meRead.queryKey,
        (current) => current && { ...current, chatPreferences: saved.chatPreferences },
      );
    },
    stale: [meRead.queryKey],
    failed: t`Could not save`,
  });
  const chatSaveDisabled = chatSave.pending || loadingAccount;

  function changeChatPreference(key: keyof typeof deviceChatPreferences, value: boolean) {
    if (me?.chatPreferences) chatSave.run({ [key]: value });
    else deviceChatPreferences[key].set(value);
  }

  const deviceTimezone = localTimezone();
  const botStyle = useSave({
    save: async (next: BotAvatarSet) => onBotAvatarSetChange?.(next),
    failed: t`Couldn't update bot style`,
  });
  const timezoneSave = useSave({
    save: async (next: string, client) => {
      await onTimezoneChange?.(next, client);
      // A zone picked by hand answers the device's prompt too, so it does not ask right after,
      // even when Settings closed while it saved.
      const device = localTimezone();
      if (queryUserId && !sameTimeZone(next, device))
        keepTimezone(queryUserId, { device, account: next });
    },
    // Usage is grouped by day in the account's timezone.
    stale: [queries.usage.breakdown.key()],
    failed: t`Couldn't update your timezone`,
  });
  const timezonePending = timezoneSave.pending;
  const selectedTimezone = timezone ?? deviceTimezone;

  function chooseLocale(next: UiLocale) {
    if (next === locale) return;
    const requestId = ++localeRequestRef.current;
    setPendingLocale(next);
    void setUiLocale(next).then(() => {
      if (requestId !== localeRequestRef.current) return;
      setPendingLocale(null);
    });
  }

  function chooseTimezone(next: string) {
    if (!onTimezoneChange || timezonePending || next === timezone) return;
    timezoneSave.run(next);
  }

  return (
    <div className="space-y-8">
      <SettingsGroup title={<Trans>Account</Trans>} data-testid="account-card">
        {editingName ? (
          <form
            className="space-y-3 px-4 py-4"
            onSubmit={(event) => {
              event.preventDefault();
              saveName();
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (!namePending) setEditingName(false);
              }
            }}
          >
            <Field>
              <FieldLabel htmlFor={nameId}>
                <Trans>Name</Trans>
              </FieldLabel>
              <Input
                id={nameId}
                autoComplete="name"
                autoFocus
                maxLength={80}
                value={nameDraft}
                disabled={namePending}
                onChange={(event) => {
                  setNameDraft(event.target.value);
                  setNameError(null);
                  nameSave.reset();
                }}
              />
              {shownNameError ? <FieldError>{shownNameError}</FieldError> : null}
            </Field>
            <FormActions>
              <Button
                type="button"
                variant="ghost"
                disabled={namePending}
                onClick={() => setEditingName(false)}
              >
                <Trans>Cancel</Trans>
              </Button>
              <Button type="submit" disabled={namePending || !nameDraft.trim()}>
                <Trans>Save</Trans>
              </Button>
            </FormActions>
          </form>
        ) : (
          <SettingsRow
            label={
              <>
                <p className="break-words">{account.label}</p>
                {email && account.label !== email ? (
                  <p className="mt-0.5 break-words text-body-sm text-muted-foreground">{email}</p>
                ) : null}
              </>
            }
            control={
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setNameDraft(account.label === email ? "" : displayName(name, ""));
                  setNameError(null);
                  nameSave.reset();
                  setEditingName(true);
                }}
              >
                <Trans>Edit</Trans>
              </Button>
            }
          />
        )}
        {me?.serverAdminSetup ? (
          <ServerAdminRow setup={me.serverAdminSetup} email={me.email} />
        ) : null}
      </SettingsGroup>

      <SettingsGroup title={<Trans>Preferences</Trans>}>
        <SettingsRow label={<Trans>Appearance</Trans>} control={<AppearancePicker />} />
        {onBotAvatarSetChange ? (
          <SettingsRow
            label={<Trans>Bot style</Trans>}
            control={
              <AvatarPackPicker
                label={t`Bot style`}
                value={botStyle.pending ? botStyle.input : botAvatarSet}
                disabled={botStyle.pending}
                onChange={(next) => botStyle.run(next)}
              >
                {onOpenBot ? <CustomAvatarsOption onOpenBot={onOpenBot} /> : null}
              </AvatarPackPicker>
            }
          />
        ) : null}
        <AppIconPicker />
        <SettingsRow
          label={
            <>
              <span id={textSizeLabelId}>
                <Trans>Text size</Trans>
              </span>
              <p className="mt-0.5 text-body-sm text-muted-foreground">
                <Trans>Saved on this device only.</Trans>
              </p>
            </>
          }
          control={
            <TextSizePicker labelId={textSizeLabelId} value={textSize} onChange={setUiTextSize} />
          }
        />
        <SettingsRow
          label={
            <span id={sidebarDensityLabelId}>
              <Trans>Sidebar density</Trans>
            </span>
          }
          control={
            <ToggleGroup
              aria-labelledby={sidebarDensityLabelId}
              data-testid="bots-sidebar-density-select"
              value={[sidebarDensity]}
              onValueChange={([next]) => {
                if (next) botsSidebarDensityPreference.set(next as BotsSidebarDensity);
              }}
              spacing={1}
              variant="segmented"
              className="grid min-w-0 grid-cols-2"
            >
              <ToggleGroupItem value="comfortable" data-testid="bots-sidebar-density-comfortable">
                <Trans>Comfortable</Trans>
              </ToggleGroupItem>
              <ToggleGroupItem value="compact" data-testid="bots-sidebar-density-compact">
                <Trans>Compact</Trans>
              </ToggleGroupItem>
            </ToggleGroup>
          }
        />
        <SettingsRow
          label={
            <span id={collectionsRailLabelId}>
              <Trans>Lists in sidebar</Trans>
            </span>
          }
          control={
            <ToggleGroup
              aria-labelledby={collectionsRailLabelId}
              data-testid="collections-rail-visibility-select"
              value={[collectionsRail]}
              onValueChange={([next]) => {
                if (next) collectionsRailPreference.set(next as CollectionsRailVisibility);
              }}
              spacing={1}
              variant="segmented"
              className="grid min-w-0 grid-cols-3"
            >
              <ToggleGroupItem value="auto" data-testid="collections-rail-auto">
                <Trans>Auto</Trans>
              </ToggleGroupItem>
              <ToggleGroupItem value="show" data-testid="collections-rail-show">
                <Trans>Show</Trans>
              </ToggleGroupItem>
              <ToggleGroupItem value="hide" data-testid="collections-rail-hide">
                <Trans>Hide</Trans>
              </ToggleGroupItem>
            </ToggleGroup>
          }
        />
        <SettingsRow
          label={<Trans>Language</Trans>}
          control={<UiLocalePicker value={locale} onChange={chooseLocale} />}
        />
        {onTimezoneChange ? (
          <div data-testid="timezone-settings">
            <SettingsRow
              label={
                <span id={timezoneId}>
                  <Trans>Timezone</Trans>
                </span>
              }
              control={
                <OptionSelect
                  aria-labelledby={timezoneId}
                  data-testid="timezone-select"
                  value={selectedTimezone}
                  disabled={timezonePending}
                  options={timezoneOptions(selectedTimezone).map((zone) => ({
                    value: zone,
                    label: zone.replaceAll("_", " "),
                  }))}
                  onValueChange={(zone) => chooseTimezone(zone)}
                  className="w-56 max-w-full"
                />
              }
            >
              {!sameTimeZone(selectedTimezone, deviceTimezone) ? (
                <div className="mt-2 flex justify-end">
                  <Button
                    variant="secondary"
                    size="sm"
                    className="h-auto max-w-full py-1.5 text-left whitespace-normal"
                    disabled={timezonePending}
                    data-testid="timezone-use-device"
                    onClick={() => chooseTimezone(deviceTimezone)}
                  >
                    <Trans comment="Switches the saved timezone to this device's, e.g. 'Use Pacific/Auckland'">
                      Use {deviceTimezone.replaceAll("_", " ")}
                    </Trans>
                  </Button>
                </div>
              ) : null}
            </SettingsRow>
          </div>
        ) : null}
      </SettingsGroup>

      {organizations.length > 1 && me?.chatPreferences?.unifiedInbox !== undefined ? (
        <SettingsGroup title={<Trans>Inbox</Trans>}>
          <SettingsSwitchRow
            label={<Trans>Unified inbox</Trans>}
            checked={me.chatPreferences.unifiedInbox}
            disabled={chatSaveDisabled}
            onCheckedChange={(unifiedInbox) => chatSave.run({ unifiedInbox })}
          />
        </SettingsGroup>
      ) : null}
      <SettingsGroup title={<Trans>Chat</Trans>}>
        <SettingsSwitchRow
          label={<Trans>Send with Enter</Trans>}
          data-testid="composer-enter-to-send-toggle"
          checked={enterToSend}
          onCheckedChange={(checked) => composerEnterToSendPreference.set(checked)}
        />
        <SettingsSwitchRow
          label={<Trans>Model picker in chat</Trans>}
          data-testid="composer-model-picker-toggle"
          checked={chat.composerModelPicker}
          disabled={chatSaveDisabled}
          onCheckedChange={(checked) => changeChatPreference("composerModelPicker", checked)}
        />
        {me?.chatPreferences?.shortReplies !== undefined && (
          <SettingsSwitchRow
            label={<Trans>Short replies in new chats</Trans>}
            description={
              <Trans>
                New bots reply in short texts. You can change this in each bot’s settings.
              </Trans>
            }
            data-testid="short-replies-toggle"
            checked={me.chatPreferences.shortReplies}
            disabled={chatSaveDisabled}
            onCheckedChange={(shortReplies) => chatSave.run({ shortReplies })}
          />
        )}
        <SettingsSwitchRow
          label={<Trans>Stream replies</Trans>}
          data-testid="response-streaming-toggle"
          checked={chat.streamReplies}
          disabled={chatSaveDisabled}
          onCheckedChange={(checked) => changeChatPreference("streamReplies", checked)}
        />
        <SettingsSwitchRow
          label={<Trans>Show tool activity and thinking</Trans>}
          data-testid="tool-activity-toggle"
          checked={showToolActivity}
          onCheckedChange={(checked) => toolActivityPreference.set(checked)}
        />
        <SettingsSwitchRow
          label={<Trans>Load web images automatically</Trans>}
          data-testid="remote-images-toggle"
          checked={loadRemoteImages}
          onCheckedChange={(checked) => remoteImagesPreference.set(checked)}
        />
        {me?.chatPreferences?.openLinksWithoutPrompt !== undefined ? (
          <SettingsSwitchRow
            label={<Trans>Open links without asking</Trans>}
            description={<Trans>A link from a bot can lead somewhere other than it shows.</Trans>}
            data-testid="open-links-without-prompt-toggle"
            checked={me.chatPreferences.openLinksWithoutPrompt}
            disabled={chatSaveDisabled}
            onCheckedChange={(openLinksWithoutPrompt) => chatSave.run({ openLinksWithoutPrompt })}
          />
        ) : null}
      </SettingsGroup>

      {desktopBridge() && me?.chatPreferences?.notificationSounds !== undefined ? (
        <SettingsGroup title={<Trans>Notifications</Trans>}>
          <SettingsSwitchRow
            label={<Trans>Notification sounds</Trans>}
            checked={me.chatPreferences.notificationSounds}
            disabled={chatSaveDisabled}
            onCheckedChange={(notificationSounds) => chatSave.run({ notificationSounds })}
          />
        </SettingsGroup>
      ) : null}

      <TrustedLinkSitesSettings />

      {showPassword || canLinkSso || passkeysSupported || unlinkedProviders.length > 0 ? (
        <SettingsGroup title={<Trans>Security</Trans>}>
          {showPassword ? (
            <ChangePasswordRow
              email={email}
              hasPassword={accountSecurity?.hasPassword !== false}
              onPasswordSet={() => {
                setAccountSecurity((current) => current && { ...current, hasPassword: true });
                setSecurityVersion((version) => version + 1);
              }}
            />
          ) : null}
          {canLinkSso ? (
            <LinkSsoRow
              provider={
                accountSecurity?.sso ? { id: "oidc", name: accountSecurity.sso.name } : undefined
              }
              onSecurity={setAccountSecurity}
            />
          ) : null}
          {unlinkedProviders.map((provider) =>
            // Krypton fork hook: Google refuses embedded browsers, so the desktop app cannot link it.
            provider.id === "google" && desktopBridge() ? (
              <SettingsRow
                key={provider.id}
                label={provider.name}
                control={
                  <span className="text-body-sm text-muted-foreground">
                    <Trans>Link in your web browser</Trans>
                  </span>
                }
              />
            ) : (
              <LinkSsoRow key={provider.id} provider={provider} onSecurity={setAccountSecurity} />
            ),
          )}
          <KryptonLinkedSignIns
            /* Krypton fork hook: Unlink a linked Google / Apple sign-in. */
            onChange={() => setSecurityVersion((version) => version + 1)}
          />
          <PasskeySettings />
        </SettingsGroup>
      ) : null}

      {/* Krypton fork hook: ApiKeysSettings and McpClientsSettings (new upstream sessionless access) stay off in Krypton; MCP access has its own Settings tab. */}
      {/* Krypton fork hook: the account archive lives in Settings > Export & import. */}
      <SettingsGroup title={<Trans>Data</Trans>} data-testid="account-data">
        {onImportAgent ? (
          <AccountDataSettings
            accountArchive={false}
            onImported={onAccountImported}
            onImportAgent={onImportAgent}
          />
        ) : null}
        <RecordingSettings />
      </SettingsGroup>

      <AccountAccess key={securityVersion} onSecurity={setAccountSecurity} />
      {/* Krypton fork hook: with email delivery, deletion is the emailed code, then DELETE. */}
      {accountSecurity?.emailDeletion ? <KryptonDeleteAccountSection email={email} /> : null}
    </div>
  );
}

// Krypton fork hook: the Usage panel lives in its own file.
export { UsageSettingsPanel } from "../../components/usage-activity";

export function ComputerSettingsPanel({
  sandboxProvider,
  onSandboxProviderChange,
  onRecoveryDismissed,
  computerSettingsEnabled = false,
  setup = true,
  children,
}: {
  sandboxProvider?: string | null;
  onSandboxProviderChange?: (sandboxProvider: string) => void;
  onRecoveryDismissed?: () => void;
  computerSettingsEnabled?: boolean;
  /** Whether the account may choose where its cloud computer runs, or must recover it. */
  setup?: boolean;
  /** The cloud computer's other rows, such as its size. */
  children?: ReactNode;
}) {
  // Once shown, the hint stays mounted so a successful check can show its confirmation.
  const unavailable = computersAreUnavailable(sandboxProvider);
  const [hintShown, setHintShown] = useState(unavailable);
  if (unavailable && !hintShown) setHintShown(true);
  return (
    <div
      data-testid="computers-setup-settings"
      className="space-y-4 [&:not(:has([data-slot=settings-row],[data-testid=computers-unavailable-hint]))]:hidden"
    >
      {setup && hintShown ? (
        <ComputersUnavailableHint
          className="text-body-sm leading-relaxed text-muted-foreground"
          sandboxProvider={sandboxProvider}
          onRecovered={onSandboxProviderChange}
          onRecoveryDismissed={onRecoveryDismissed}
        />
      ) : null}
      {/* Shown once any of its rows is: each loads on its own and may have nothing to show. */}
      <div className="[&:not(:has([data-slot=settings-row]))]:hidden">
        <SettingsGroup title={<Trans>Cloud computer</Trans>}>
          {/* The server decides what an account may change, including removing keys it saved. */}
          {setup && computerSettingsEnabled && sandboxProvider ? (
            <ComputerProviderSettings scope="account" />
          ) : null}
          {children}
        </SettingsGroup>
      </div>
    </div>
  );
}

/** Change password, or for an account without one (Google, Apple, SSO, email code) set a first one. */
function ChangePasswordRow({
  email,
  hasPassword,
  onPasswordSet,
}: {
  email?: string | null;
  hasPassword: boolean;
  onPasswordSet: () => void;
}) {
  const { t } = useLingui();
  const { withIdentityConfirmation, identityDialog } = useIdentityConfirmation();
  const [open, setOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [mismatch, setMismatch] = useState(false);
  const change = useSave({
    save: async (passwords: { currentPassword: string; newPassword: string }) => {
      if (!hasPassword) {
        // Krypton fork hook: an account without a password sets a first one, after identity confirmation.
        await withIdentityConfirmation(() => addPassword(passwords.newPassword));
        return;
      }
      const result = await authClient
        .changePassword({ ...passwords, revokeOtherSessions: true })
        .catch(() => {
          throw new Error(t`Could not reach the server`);
        });
      if (result.error) throw new Error(authErrorText(result.error, t`Could not change password`));
    },
    onSaved: () => {
      setCurrentPassword("");
      setNewPassword("");
      setConfirmation("");
      setOpen(false);
      toast.success(t`Password updated`);
      if (!hasPassword) onPasswordSet(); // Krypton fork hook
    },
  });
  const pending = change.pending;
  const error = change.error?.message ?? (mismatch ? t`Passwords do not match` : null);

  function changePassword() {
    if (pending) return;
    change.reset();
    if (newPassword !== confirmation) {
      setMismatch(true);
      return;
    }
    setMismatch(false);
    change.run({ currentPassword, newPassword });
  }

  function close() {
    setOpen(false);
    setCurrentPassword("");
    setNewPassword("");
    setConfirmation("");
    setMismatch(false);
    change.reset();
  }

  return (
    <SettingsRow
      label={
        <>
          <Trans>Password</Trans>
          {hasPassword ? null : (
            <p className="mt-0.5 text-body-sm text-muted-foreground">
              <Trans>
                You sign in with Google, Apple or an email code. Add a password to also sign in with
                email and password.
              </Trans>
            </p>
          )}
        </>
      }
      control={
        open ? null : (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setOpen(true);
            }}
          >
            {hasPassword ? <Trans>Change password</Trans> : <Trans>Set a password</Trans>}
          </Button>
        )
      }
    >
      {identityDialog}
      {open ? (
        <form
          className="mt-3"
          onSubmit={(event) => {
            event.preventDefault();
            changePassword();
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !pending) {
              event.stopPropagation();
              close();
            }
          }}
        >
          <div className="grid gap-3">
            <input
              type="text"
              name="username"
              autoComplete="username"
              value={email ?? ""}
              readOnly
              tabIndex={-1}
              aria-hidden="true"
              className="sr-only"
            />
            {hasPassword ? (
              <SettingsPasswordInput
                label={t`Current password`}
                autoComplete="current-password"
                autoFocus
                value={currentPassword}
                onChange={setCurrentPassword}
              />
            ) : null}
            <SettingsPasswordInput
              label={t`New password`}
              autoComplete="new-password"
              autoFocus={!hasPassword}
              value={newPassword}
              onChange={setNewPassword}
            />
            <SettingsPasswordInput
              label={t`Confirm password`}
              autoComplete="new-password"
              value={confirmation}
              onChange={setConfirmation}
            />
          </div>
          {error ? <FieldError className="mt-3">{error}</FieldError> : null}
          <FormActions className="mt-4">
            <Button type="button" variant="ghost" disabled={pending} onClick={close}>
              <Trans>Cancel</Trans>
            </Button>
            <Button
              type="submit"
              disabled={pending || (hasPassword && !currentPassword) || !newPassword}
            >
              {pending && hasPassword ? <Trans>Changing…</Trans> : null}
              {pending && !hasPassword ? <Trans>Saving…</Trans> : null}
              {pending ? null : <Trans>Save</Trans>}
            </Button>
          </FormActions>
        </form>
      ) : null}
    </SettingsRow>
  );
}

function SettingsPasswordInput({
  label,
  autoComplete,
  autoFocus,
  value,
  onChange,
}: {
  label: string;
  autoComplete: "current-password" | "new-password";
  autoFocus?: boolean;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        type="password"
        autoComplete={autoComplete}
        autoFocus={autoFocus}
        minLength={autoComplete === "new-password" ? MIN_PASSWORD_LENGTH : undefined}
        maxLength={MAX_PASSWORD_LENGTH}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  );
}

function UiLocalePicker({
  value,
  onChange,
}: {
  value: UiLocale;
  onChange: (locale: UiLocale) => void;
}) {
  const { t } = useLingui();
  return (
    <OptionSelect
      className="w-56 max-w-full"
      data-testid="ui-locale-select"
      aria-label={t`Language`}
      options={UI_LOCALES.map((code) => ({
        value: code,
        label: APP_LOCALE_LABELS[code],
      }))}
      value={value}
      onValueChange={onChange}
    />
  );
}

const Recordings = lazy(async () => ({
  default: (await import("../shell/meetings/in-person-meeting")).InPersonMeeting,
}));
function RecordingSettings() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <SettingsRow
        label={<Trans>Meeting recordings</Trans>}
        control={
          <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
            <Trans>Manage</Trans>
          </Button>
        }
      />
      {open ? (
        <Suspense>
          <Recordings onClose={() => setOpen(false)} />
        </Suspense>
      ) : null}
    </>
  );
}
