// Modified for the Krypton fork, October 2026: Providers and Export & import (last) sections, and Usage directly before Billing, in the shared settings list.
import { useLingui } from "@lingui/react/macro";
import {
  ArrowDownUp,
  Brain,
  Building2,
  Cable,
  CloudDownload,
  Cpu,
  CreditCard,
  FlaskConical,
  Gauge,
  KeyRound,
  Mail,
  Layers,
  MessageCircle,
  Monitor,
  MousePointer2,
  Plug,
  ScrollText,
  Settings,
  ShieldCheck,
  Volume2,
  Wallet,
} from "lucide-react";
import type { ComponentType } from "react";
import { desktopBridge } from "../../lib/platform/desktop";
import { useDesktopPhoneAccess } from "../../lib/platform/use-desktop-phone-access";
import type { SettingsSection } from "../shell/shell-overlay-url";

export type SettingsNavItem = {
  id: SettingsSection;
  label: string;
  icon: ComponentType<{ className?: string; strokeWidth?: number }>;
  /** One line under the page title, only where the name alone does not say what the page is for. */
  description?: string;
  keywords?: string[];
};

/** The settings sections this deployment offers, in nav order; a Space's own page opens from Spaces. */
export function useSettingsNavItems(available: {
  messaging: boolean;
  wallet: boolean;
  computer: boolean;
  billing: boolean;
  updates: boolean;
  labs: boolean;
}) {
  const { t } = useLingui();
  const { phoneAccess } = useDesktopPhoneAccess();
  const desktop = desktopBridge();
  const live = desktop?.platform === "darwin" || desktop?.platform === "win32";
  const navItems: SettingsNavItem[] = [
    // The essentials, then what bots can use, then how work is organized, then optional
    // features, then the account's usage and billing, then experiments.
    { id: "general", label: t`General`, icon: Settings },
    { id: "providers", label: t`Providers`, icon: Plug }, // Krypton fork hook: right before Models
    { id: "models", label: t`Models`, icon: Cpu, description: t`Which LLMs your bots use.` },
    {
      id: "confirmations",
      label: t`Approvals`,
      icon: ShieldCheck,
      description: t`When bots check with you before acting.`,
    },
    {
      id: "vault",
      label: t`Vault`,
      icon: KeyRound,
      description: t`Logins and keys your bots can use.`,
    },
    ...(available.wallet
      ? [
          {
            id: "wallet" as const,
            label: t`Wallet`,
            icon: Wallet,
            description: t`Where your bots pay from.`,
          },
        ]
      : []),
    ...(available.computer || phoneAccess
      ? [
          {
            id: "computer" as const,
            label: phoneAccess ? t`Computers & phones` : t`Computers`,
            keywords: phoneAccess ? [t`Pair phone`, t`Phone access`] : undefined,
            icon: Monitor,
          },
        ]
      : []),
    {
      id: "memory",
      label: t`Memory`,
      icon: Brain,
      description: t`What your bots remember between chats.`,
    },
    {
      id: "voice",
      label: t`Voice`,
      icon: Volume2,
      description: t`Calls, dictation, and replies read aloud.`,
    },
    ...(desktop?.pointAskSettings
      ? [
          {
            id: "live" as const,
            label: live ? t`Live control` : t`Point and Ask`,
            icon: MousePointer2,
            keywords: [t`Point and Ask`, t`Point Ask`, t`Keyboard shortcut`, t`Menu bar`, t`Tray`],
            description: live
              ? t`Control apps by voice with Live, or select part of the screen with Point and Ask.`
              : undefined,
          },
        ]
      : []),
    ...(available.messaging
      ? [
          {
            id: "messaging" as const,
            label: t`Messaging`,
            icon: MessageCircle,
            description: t`Chat with your bots from other apps.`,
          },
        ]
      : []),
    { id: "usage", label: t`Usage`, icon: Gauge }, // Krypton fork: directly before Billing
    { id: "logs", label: t`Logs`, icon: ScrollText }, // Krypton fork hook
    ...(available.billing ? [{ id: "billing" as const, label: t`Billing`, icon: CreditCard }] : []),
    { id: "mcp" as const, label: t`MCP`, icon: Cable }, // Krypton fork hook: after Billing
    // Krypton fork hook: every account sets its bot alerts here.
    { id: "notifications" as const, label: t`Notifications`, icon: Mail },
    // Krypton fork hook: Organization follows Notifications.
    {
      id: "spaces",
      label: t`Spaces`,
      icon: Layers,
      description: t`Spaces keep work apart. Bots, chats, memory and computers never cross between them.`,
    },
    { id: "organization", label: t`Organization`, icon: Building2 },
    ...(available.labs ? [{ id: "labs" as const, label: t`Labs`, icon: FlaskConical }] : []),
    ...(available.updates
      ? [{ id: "updates" as const, label: t`Updates`, icon: CloudDownload }]
      : []),
    // Krypton fork hook: Export & import last (owner 2026-10-29).
    { id: "data", label: t`Export & import`, icon: ArrowDownUp },
  ];
  return { navItems, hasPhoneAccess: Boolean(phoneAccess) };
}
