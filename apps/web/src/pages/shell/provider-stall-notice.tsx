// Krypton fork, October 2026: the provider is failing; offer another model or provider.
import type { ProviderTrouble } from "@krypton/contracts";
import { Button } from "@krypton/ui-web";
import { useLingui } from "@lingui/react/macro";
import { X } from "lucide-react";
import { useEffect, useState } from "react";

/** A bubble above the Stop button, chevron pointing at it. Remounts per stall, so Dismiss lasts one stall. */
export function ProviderStallNotice({
  reason,
  onSwitchModel,
  onAddProvider,
}: {
  reason: ProviderTrouble["reason"];
  onSwitchModel: () => void;
  onAddProvider: () => void;
}) {
  const { t } = useLingui();
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    if (dismissed) return;
    const onKeyDown = (event: KeyboardEvent) => {
      // The composer's own Escape (closing the mention picker) wins.
      if (event.key === "Escape" && !event.defaultPrevented) setDismissed(true);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [dismissed]);
  if (dismissed) return null;
  const message = {
    rate_limited: t`The AI provider is rate-limiting requests.`,
    overloaded: t`The AI provider is overloaded.`,
    not_responding: t`The AI provider isn't responding.`,
    unavailable: t`The AI provider is having trouble.`,
  }[reason];
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="provider-stall-notice"
      className="absolute bottom-full end-0 z-40 mb-3 w-64 max-w-[calc(100vw-2rem)] rounded-lg bg-popover p-3 text-body text-popover-foreground shadow-md ring-1 ring-foreground/10 animate-in fade-in-0 slide-in-from-bottom-1 duration-150 motion-reduce:animate-none"
    >
      <div className="flex items-start gap-2">
        <p className="flex-1 leading-snug">{message}</p>
        <button
          type="button"
          aria-label={t`Dismiss`}
          onClick={() => setDismissed(true)}
          className="-me-1 -mt-1 inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X aria-hidden="true" size={14} />
        </button>
      </div>
      <div className="mt-2.5 flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={onSwitchModel}>
          {t`Switch model`}
        </Button>
        <Button size="sm" variant="outline" onClick={onAddProvider}>
          {t`Add provider`}
        </Button>
      </div>
      <span
        aria-hidden="true"
        className="absolute -bottom-1.5 end-2.5 size-3 rotate-45 border-r border-b border-foreground/10 bg-popover"
      />
    </div>
  );
}
