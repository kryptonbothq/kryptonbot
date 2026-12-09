<!-- Added for the Krypton fork, November 2026. Pinned from AGENTS.md. -->
# Open-source boundary (pinned)

The open-source repository is the same product as Krypton Cloud, minus the parts that only make
sense as a paid hosted service. Every core fix and feature ships to both. When in doubt, it goes to
open source.

## Cloud-only (never in the open-source repository)

- Admin: the operator console, customer management, audit, bulk actions.
- Billing: Stripe, plans, credits, invoices, dunning, refunds, plan limits and metering.
- Krypton AI: included credits and the managed model provider.
- Premium MCP catalog backends: the app, ads, Gmail and trading gateways, MCP access keys,
  the hosted MCP address, entitlements and the plan gate.
- Cloud computers: VPS provisioning and lifecycle.
- Outreach and marketing mail.
- Official app flavors locked to the hosted service (store mobile apps, hosted desktop downloads).
- The hosted marketing site's own content.

## Everything else ships to open source too

Agent runtime, tools, memory, skills, providers (including priority failover), integrations,
plugins, chat, desktop and mobile source, settings, export and import, UI and UX fixes, tests.

## Mailbux in open source (owner 2026-11-03: "both goes to free and open source")

- Mailbux (mailbox address + app password, up to 10 per member) and the Mailbux Management API (the
  member's own management token, bot tools, create-and-attach) are connectable in the open-source
  edition and on the Free plan, never metered. They are the customer's own Mailbux account.
- Code: `infra/mailbux/` (the gateway, no imports from any Cloud-only gateway),
  `infra/compose/docker-compose.mailbux.yml`, `apps/api/src/krypton-mailbux*.ts`, the contracts
  `krypton-mailbux*.ts`, the skills, the web forms. `KRYPTON_MAILBUX_ENABLED=false` turns both off; no
  Cloud flag is needed.
- Still Cloud-only around them: the hosted per-app MCP address and MCP access keys, the Admin
  per-customer switch and the plan gate.

## Catalog in open source

- The free catalog from upstream is built in, connectable, with no limits.
- Krypton's curated and premium apps appear only as display cards (name, description, icon),
  locked, with an upgrade link to the hosted MCP plan sign-up. No hosted MCP address, endpoint or
  connect logic is built in.
- The same catalog shows in Integrations and in the onboarding Apps step.

## Process

After every release, compare the release tree with the open-source main branch, port every change
that is not cloud-only, run the leak scan, and push. No per-fix approval is needed.
