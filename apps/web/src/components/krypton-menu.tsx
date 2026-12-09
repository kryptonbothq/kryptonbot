// Krypton fork, October 2026: Discord (Community & Support) and the krypton.bot website link on Krypton Cloud, Support elsewhere, and "Get the cloud version" in the account menu. Cookie settings moved to the Settings modal.
import {
  Button,
  buttonVariants,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@krypton/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import {
  Brain,
  Check,
  Cloud,
  ExternalLink,
  Globe,
  LifeBuoy,
  Lock,
  MessageCircle,
  MonitorSmartphone,
  Plug,
  RefreshCw,
  Server,
} from "lucide-react";
import { useSyncExternalStore } from "react";
import { useIsKryptonCloud, useKryptonClientConfig } from "../lib/krypton-features";

// Krypton Cloud's support link is the open Discord community; self-hosters may point it elsewhere.
function isDiscordLink(url: string): boolean {
  return /^https:\/\/(discord\.gg|(www\.)?discord\.com)\//.test(url);
}

// The menu unmounts when it closes, so the dialog it opens keeps its open state here.
let cloudDialogOpen = false;
const listeners = new Set<() => void>();
function setCloudDialogOpen(open: boolean) {
  cloudDialogOpen = open;
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const itemClass = "h-9 w-full justify-start gap-2.5 font-normal";

/** The open-outside mark at the row's end edge (left in right-to-left), with a screen-reader hint. */
function OpensOutside() {
  return (
    <>
      <ExternalLink
        className="ms-auto shrink-0 text-muted-foreground rtl:-scale-x-100"
        strokeWidth={1.75}
        aria-hidden="true"
        data-testid="opens-outside"
      />
      <span className="sr-only">
        <Trans>Opens in a new tab</Trans>
      </span>
    </>
  );
}

/** Menu rows: Support when configured, and the cloud offer on self-hosted installs. */
export function KryptonMenuItems({ onNavigate }: { onNavigate?: () => void }) {
  const config = useKryptonClientConfig();
  const isCloud = useIsKryptonCloud();
  return (
    <>
      {isCloud ? (
        <a
          className={`${buttonVariants({ variant: "ghost" })} ${itemClass}`}
          href={config.cloudUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="menu-website"
        >
          <Globe className="text-muted-foreground" strokeWidth={1.75} />
          {/* Owner, 2026-10-31: the brand with a capital K, not the bare hostname. */}
          <span>Krypton.bot</span>
          <OpensOutside />
        </a>
      ) : null}
      {config.supportUrl ? (
        <a
          className={`${buttonVariants({ variant: "ghost" })} ${itemClass}`}
          href={config.supportUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="menu-support"
        >
          {/* ponytail: generic chat icon; lucide has no Discord mark and self-hosters may link elsewhere. */}
          <MessageCircle className="text-muted-foreground" strokeWidth={1.75} />
          {/* Krypton fork: long labels (other languages, narrow phones) end in an ellipsis, never a scrollbar. */}
          <span className="min-w-0 truncate">
            {isDiscordLink(config.supportUrl) ? (
              <Trans>Discord (Community & Support)</Trans>
            ) : (
              <Trans>Support</Trans>
            )}
          </span>
          <OpensOutside />
        </a>
      ) : null}
      {isCloud ? null : (
        <Button
          variant="ghost"
          className={itemClass}
          data-testid="menu-cloud-version"
          onClick={() => {
            setCloudDialogOpen(true);
            onNavigate?.();
          }}
        >
          <Cloud className="text-muted-foreground" strokeWidth={1.75} />
          <Trans>Get the cloud version</Trans>
        </Button>
      )}
    </>
  );
}

/** Mounted beside the menu, not inside it. */
export function KryptonCloudDialog() {
  const { t } = useLingui();
  const open = useSyncExternalStore(subscribe, () => cloudDialogOpen);
  const config = useKryptonClientConfig();
  const benefits: Array<{ icon: typeof Cloud; label: string }> = [
    { icon: MonitorSmartphone, label: t`Your own private cloud computer, on 24/7` },
    { icon: Server, label: t`No servers or installs` },
    { icon: Brain, label: t`Built-in Supermemory for each workspace` },
    { icon: Plug, label: t`One-click MCP app catalog` },
    { icon: LifeBuoy, label: t`Support` },
    { icon: RefreshCw, label: t`Automatic updates` },
    { icon: Lock, label: t`Encrypted at rest` },
  ];
  return (
    <Dialog open={open} onOpenChange={setCloudDialogOpen}>
      {open ? (
        <DialogContent className="sm:max-w-sm" data-testid="cloud-version-dialog">
          <DialogTitle>
            <Trans>Krypton Bot Cloud</Trans>
          </DialogTitle>
          <DialogDescription>
            <Trans>The same app, hosted and wired for you.</Trans>
          </DialogDescription>
          <ul className="grid gap-2 text-body">
            {benefits.map(({ icon: Icon, label }) => (
              <li key={label} className="flex items-center gap-2.5">
                <Icon size={16} className="shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0 flex-1">{label}</span>
                <Check size={14} className="shrink-0 text-success" aria-hidden="true" />
              </li>
            ))}
          </ul>
          <a
            className={`${buttonVariants()} w-full`}
            href={`${config.cloudUrl}/sign-up`}
            target="_blank"
            rel="noreferrer"
            onClick={() => setCloudDialogOpen(false)}
          >
            <Trans>Get started</Trans>
          </a>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}
