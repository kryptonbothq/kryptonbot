import { Button, toast } from "@krypton/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useEffect, useState, useSyncExternalStore } from "react";
import { clientUpdates } from "../lib/platform/client-update";

const CLIENT_UPDATE_TOAST = "client-update";

type Updates = Pick<
  ReturnType<typeof clientUpdates>,
  "ready" | "subscribe" | "reloadNow" | "reloadWouldLoseWork"
>;

/**
 * Offers a reload once a newer web build is live (browser tab and desktop app alike). Never
 * steals focus; typed drafts are saved per keystroke and survive the reload, so only work a draft
 * cannot keep (attachments, a send in flight, a call) asks for a second confirmation.
 */
export function ClientUpdateToast({ updates = clientUpdates() }: { updates?: Updates }) {
  const ready = useSyncExternalStore(updates.subscribe, updates.ready, () => null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const visible = ready !== null && ready !== dismissed;
  useEffect(() => {
    if (!visible) return;
    toast.custom(
      () => <ClientUpdatePrompt updates={updates} onLater={() => setDismissed(ready)} />,
      { id: CLIENT_UPDATE_TOAST, duration: Number.POSITIVE_INFINITY, dismissible: false },
    );
    return () => {
      toast.dismiss(CLIENT_UPDATE_TOAST);
    };
  }, [visible, ready, updates]);
  return null;
}

export function ClientUpdatePrompt({
  updates,
  onLater,
}: {
  updates: Updates;
  onLater: () => void;
}) {
  const { t } = useLingui();
  const [confirming, setConfirming] = useState(false);
  const reload = () => {
    if (!confirming && updates.reloadWouldLoseWork()) setConfirming(true);
    else updates.reloadNow();
  };
  return (
    <aside
      role="status"
      aria-label={t`App update`}
      className="w-full rounded-xl border border-border bg-card p-3 text-card-foreground shadow-lg"
    >
      <p className="text-body font-medium">
        <Trans>A new version of Krypton is ready</Trans>
      </p>
      {confirming ? (
        <p className="mt-1 text-body text-muted-foreground">
          <Trans>
            Reloading now would end your call or lose attachments or a message that is still
            sending.
          </Trans>
        </p>
      ) : null}
      <div className="mt-2 flex items-center gap-2">
        <Button onClick={reload}>
          {confirming ? <Trans>Reload anyway</Trans> : <Trans>Reload</Trans>}
        </Button>
        <Button variant="ghost" onClick={onLater}>
          <Trans>Later</Trans>
        </Button>
      </div>
    </aside>
  );
}
