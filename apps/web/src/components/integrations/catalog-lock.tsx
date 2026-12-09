// Krypton fork, November 2026: the one premium-card action for Integrations and onboarding (owner
// 2026-11-01): a Krypton Cloud app is display-only in the free edition, and "Cloud version" opens
// Krypton Cloud sign-up on the MCP plan (kryptonUpgradeTarget(..., "mcp")) in a new tab.
import { buttonVariants, cn } from "@krypton/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "react-router-dom";

export function CloudVersionLink({
  name,
  upgrade,
  className,
}: {
  name: string;
  upgrade: { href: string; external: boolean };
  className?: string;
}) {
  const { t } = useLingui();
  const linkClass = cn(buttonVariants({ size: "sm", variant: "outline" }), className);
  const aria = t`${name} is a Krypton Cloud app. Get the MCP plan on Krypton Cloud (opens in a new tab)`;
  return upgrade.external ? (
    <a
      className={linkClass}
      href={upgrade.href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={aria}
      data-testid="catalog-cloud_version"
    >
      <Trans>Cloud version</Trans>
    </a>
  ) : (
    <Link className={linkClass} to={upgrade.href} data-testid="catalog-cloud_version">
      <Trans>Cloud version</Trans>
    </Link>
  );
}
