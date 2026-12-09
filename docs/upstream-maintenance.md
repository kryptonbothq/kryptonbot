<!-- Modified for the Krypton fork, October 2026: application identity and runtime namespace. -->
# Maintaining Krypton

Krypton is based on an Apache-2.0 licensed open-source project. Its copyright,
license and attribution are retained in `LICENSE` and `NOTICE`.
`docs/fork-modifications.json` records explicit per-file notices, including
strict metadata formats and binary assets that cannot carry source comments.
Comment-capable files carry a prominent modification notice, and package
manifests carry valid `x-krypton-modified` metadata. Later commits must describe
their modifications and retain these notices.

Desktop distributions include canonical LICENSE and NOTICE resources. Mobile
build configuration embeds both canonical texts into native manifest extra
metadata without adding a settings screen. Server/helper images retain them;
the computer image has a narrow build context and therefore carries checked
canonical copies. After changing NOTICE, run `node scripts/sync-legal-notices.mjs`.
`pnpm branding:check` and distribution tests reject copy drift.

## Releases and upstream catch-ups

The maintainers develop Krypton in a private repository that also holds the
hosted krypton.bot service. Upstream catch-ups are merged and reviewed there.
Each Krypton release reaches this repository as one commit,
`sync: krypton release <date>`, with the hosted-service parts removed (see
[Public and cloud repositories](./cloud-repo.md)).

Before a release is published here:

1. `pnpm install --frozen-lockfile`, `pnpm branding:check`, `pnpm check` and
   `pnpm test` pass on a supported Node release.
2. Every changed file is reviewed for secrets and private deployment details.
3. Build artifacts come from the reviewed commit, with pinned image digests or
   immutable source-addressed tags.

## Branding exceptions

The branding scanner checks tracked paths and source plus new unignored files.
`docs/branding-exceptions.json` permits only exact lines with a reason, and only
legal notices and compatibility identifiers qualify. A newly introduced runtime,
UI or update destination must be renamed, not allowlisted. Stale exceptions fail
the audit.
