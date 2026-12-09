# Public and cloud repositories

Krypton Bot lives in two repositories:

```
kryptonbothq/kryptonbot-cloud  private: development, upstream catch-ups, runs krypton.bot
      │  one "sync: krypton release <date>" commit per release,
      │  hosted-service parts removed
      ▼
kryptonbothq/kryptonbot        public, Apache-2.0, self-host
```

- **Public** (`kryptonbothq/kryptonbot`) is the full self-host app: bots, computers, routines,
  skills, the Bot Marketplace, memory, encryption and every fix that is not tied to hosting it.
- **Cloud** (`kryptonbothq/kryptonbot-cloud`) adds only what the hosted service needs: admin,
  plans, billing and credits, dedicated server provisioning, the hosted app catalog and its
  gateways, hosted sign-up settings and the krypton.bot deploy tooling.
- **Deploys** of krypton.bot come from cloud `main`, never from public.

## Contributing

Open pull requests against public `main`. Accepted changes are carried into the next release, so
a fix reaches both repositories.

## Keeping the hosted parts separate

- Hosted-only code lives in its own files (for example `apps/api/src/krypton-vps.ts`), plus
  hooks in shared files that call into them.
- Every hosted feature sits behind a setting that is off by default and fails closed: without it,
  chat, bots, computers and memory keep working on a self-hosted install.
- Public may show a "Get the cloud version" entry that links to krypton.bot; cloud hides it.

## Secrets

Neither repository holds secrets. Production keys (Stripe, Supermemory, OAuth, signing keys) live in
the deployment's environment or secret store, never in Git. Public is open source: every release
is checked for secrets before it is pushed.
