// Added for the Krypton fork, November 2026: self-host onboarding step "Try the cloud version".
// Shows what Cloud adds and links to sign-up. Prices come from Cloud's public plans endpoint; when
// it is unreachable the step simply shows no prices.
import { buttonVariants } from "@krypton/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { Blocks, Brain, Server } from "lucide-react";
import { useEffect, useState } from "react";

type PublicPlan = { id: string; priceCents: number };

/** Cloud's public plan prices (GET /api/v1/krypton/plans, no credentials); null until known. */
export function useKryptonCloudPlans(cloudUrl: string): PublicPlan[] | null {
  const [plans, setPlans] = useState<PublicPlan[] | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`${cloudUrl}/api/v1/krypton/plans`, {
      credentials: "omit",
      headers: { accept: "application/json" },
      signal: controller.signal,
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { plans?: unknown } | null) => {
        if (!Array.isArray(body?.plans)) return;
        setPlans(
          body.plans.filter(
            (plan): plan is PublicPlan =>
              typeof plan?.id === "string" && Number.isFinite(plan?.priceCents),
          ),
        );
      })
      .catch(() => {
        // Offline or blocked: the step works without prices.
      });
    return () => controller.abort();
  }, [cloudUrl]);
  return plans;
}

export function KryptonTryCloud({ cloudUrl }: { cloudUrl: string }) {
  const { i18n } = useLingui();
  const plans = useKryptonCloudPlans(cloudUrl);
  const pro = plans?.find((plan) => plan.id === "pro");
  const price =
    pro && pro.priceCents > 0
      ? new Intl.NumberFormat(i18n.locale || "en", {
          style: "currency",
          currency: "USD",
          minimumFractionDigits: pro.priceCents % 100 === 0 ? 0 : 2,
        }).format(pro.priceCents / 100)
      : null;
  const items = [
    {
      icon: Server,
      title: <Trans>Your own private cloud computer, on 24/7</Trans>,
      text: <Trans>Your bots keep working while your machine sleeps.</Trans>,
    },
    {
      icon: Brain,
      title: <Trans>Memory that learns</Trans>,
      text: <Trans>Bots remember people, projects and preferences across chats.</Trans>,
    },
    {
      icon: Blocks,
      title: <Trans>75+ apps</Trans>,
      text: <Trans>Gmail, Slack, Notion, ads and more, connected in one click.</Trans>,
    },
  ];
  return (
    <div data-testid="krypton-try-cloud">
      <ul className="mt-6 flex flex-col gap-3">
        {items.map(({ icon: Icon, title, text }, index) => (
          <li key={index} className="flex items-start gap-3 rounded-xl border border-border p-4">
            <Icon size={18} className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span>
              <span className="block text-body font-medium">{title}</span>
              <span className="block text-body text-muted-foreground">{text}</span>
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-6 flex flex-col items-start gap-2">
        <a
          className={buttonVariants()}
          href={`${cloudUrl}/sign-up`}
          target="_blank"
          rel="noreferrer"
        >
          <Trans>Try Krypton Cloud</Trans>
        </a>
        {price ? (
          <p className="text-label text-muted-foreground" data-testid="krypton-try-cloud-price">
            <Trans>Pro from {price} a month. Free to start.</Trans>
          </p>
        ) : null}
      </div>
    </div>
  );
}
