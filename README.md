<!-- Modified for the Krypton fork, October 2026: application identity and runtime namespace. -->
<!-- Modified for the Krypton fork, October 2026: Mobile app section. -->
<!-- Modified for the Krypton fork, October 2026: README restructured around Krypton Cloud, comparison and features. -->
<!-- Modified for the Krypton fork, November 2026: community and support links, product screenshots. -->
<!-- Modified for the Krypton fork, November 2026: new header, intro and the self-learning section. -->
<!-- Modified for the Krypton fork, November 2026: Apps section, official apps are Krypton Cloud only. -->
<p align="center">
  <a href="https://krypton.bot"><img src="./apps/www/public/brand/krypton-mark.png" width="96" height="96" alt="Krypton Bot logo"></a>
</p>

<h1 align="center">Krypton Bot: the open-source, self-learning AI agent team with its own computers</h1>

<p align="center"><strong>Bots that work on real computers, learn your business and get better with every task. Self-host it for free, or start in seconds on Krypton Cloud.</strong></p>

<p align="center">
  <a href="https://discord.gg/x455QKke2M"><img src="https://img.shields.io/badge/Discord-Join%20the%20community-5865F2?logo=discord&logoColor=white" alt="Join the Krypton Bot Discord community"></a>
  <a href="https://krypton.bot/support"><img src="https://img.shields.io/badge/Support-krypton.bot%2Fsupport-0F172A" alt="Krypton Bot support"></a>
  <a href="https://krypton.bot"><img src="https://img.shields.io/badge/Website-krypton.bot-2563EB" alt="krypton.bot website"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-Apache--2.0-16A34A" alt="Apache-2.0 license"></a>
</p>

<p align="center">
  <a href="https://krypton.bot/sign-up"><strong>Try Krypton Cloud free</strong></a> &nbsp;·&nbsp; <a href="./docs/self-host.md">Self-host in minutes</a><br>
  <a href="./README.md">English</a> | <a href="./README.zh-CN.md">简体中文</a> | <a href="./README.ja.md">日本語</a>
</p>

<p align="center"><sub>SPONSORED BY</sub></p>

<table align="center">
  <tr>
    <td align="center" width="50%">
      <a href="https://mailbux.com"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/sponsors/mailbux-white.png"><img src="./docs/sponsors/mailbux.png" height="44" alt="Mailbux"></picture></a><br>
      <sub><strong><a href="https://mailbux.com">Mailbux.com</a></strong><br>Business email hosting on your own domain, free to start</sub>
    </td>
    <td align="center" width="50%">
      <a href="https://cloudwish.com"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/sponsors/cloudwish-white.png"><img src="./docs/sponsors/cloudwish.png" height="30" alt="CloudWish"></picture></a><br>
      <sub><strong><a href="https://cloudwish.com">CloudWish.com</a></strong><br>Email, web hosting and FullSpeed servers for your business</sub>
    </td>
  </tr>
</table>

**Krypton Bot gives every AI agent a real computer and a seat on your team.**

- **A real computer for every bot.** A private Linux desktop with a Chromium browser, a terminal and files.
- **Works like a person.** It signs in to your tools, clicks and types, and comes back with the result.
- **Learns from every task.** It remembers what you teach it and turns procedures that worked into
  skills, so it gets better over time.
- **A whole team in plain sight.** Run many bots in parallel, watch any screen live and take over at
  any time.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/readme-hero-dark.png">
  <img src="./docs/readme-hero.png" width="1440" alt="Krypton Bot dashboard: a sidebar of bots, an open chat where the Scout bot compares competitor pricing in a table and sets up a weekly routine, and the bot’s live computer screen with its routines">
</picture>

<table>
  <tr>
    <td align="center" width="33%"><img src="./docs/images/mobile-home.png" width="240" alt="Krypton Bot phone app: a list of bots, each with a role and the latest message, such as Scout for market research and Inbox sorting email"></td>
    <td align="center" width="33%"><img src="./docs/images/mobile-chat.png" width="240" alt="Krypton Bot phone app: a chat where the Scout bot compares four project tools and recommends one"></td>
    <td align="center" width="33%"><img src="./docs/images/mobile-computer.png" width="240" alt="Krypton Bot phone app: the live screen of a team computer showing a budget spreadsheet, with a Take control button"></td>
  </tr>
  <tr>
    <td align="center"><sub>Your bots on iPhone and Android</sub></td>
    <td align="center"><sub>Chat with any bot</sub></td>
    <td align="center"><sub>Watch its computer or take control</sub></td>
  </tr>
</table>

## Bots that learn and evolve

Teach a bot once and it remembers. When a way of working has proven itself on real tasks, it becomes a
skill your whole team reuses. Every bot gets a little better with every task.

- **Learns as it works.** Tell or correct a bot in chat, the way you would a new hire. It saves the fact
  to memory on its own and recalls it in later chats and routines.
- **Writes and refines its own skills.** Under the default team rules, your manager bot saves a
  procedure as a reusable skill once it has worked on real tasks, ideally twice, and updates the skill
  as it learns more. Other bots suggest skill ideas to the manager.
- **Learns by watching you.** Choose **Teach a task**, do the job yourself on the bot's computer
  while it records, and the bot turns the recording into a skill draft you review and save.
- **Shares what it learns.** Skills are available to every bot in the workspace. Type `/` in the
  message box to run one on purpose.
- **Remembers your business.** Each bot keeps its own `MEMORY.md`, plus recall by meaning through the
  built-in Supermemory server that runs on your own machine. Switch memory to **Shared** and your bots
  save to and recall from one team memory. See [Built-in memory](#built-in-memory).
- **Improves on a schedule.** Routines rerun recurring jobs, such as a morning inbox sweep, with
  everything the bots have learned so far.
- **You stay in control.** See, edit or forget any memory in **Settings → Memory**, edit or delete any
  skill in **Skills**, and change the team rules, which are plain text.

> **You:** "Acme wants the weekly report as a PDF, not a sheet."<br>
> **Memory:** `Acme: weekly report as PDF` → **Skill:** `/weekly-client-report`, after it worked on two
> real tasks → **Team:** every bot can use it.

## Krypton Cloud: no setup

**[Sign up at krypton.bot](https://krypton.bot/sign-up)** and your workspace is ready in seconds.
No servers, no Docker, no installs.

- **Nothing to set up.** Sign up, open your workspace and start giving bots tasks.
- **Apps included.** The one-click app catalog is built in, so your bots can connect to tools right
  away. You can also add your own MCP servers, with no limit on any plan.
- **Desktop and mobile apps.** One account across the web, the Windows, macOS and Linux desktop apps,
  and the iPhone and Android apps.
- **Leave or come back any time.** Export your workspace and import it into the open-source edition
  later, or move from the open-source edition into Cloud. Export and import work in both
  directions. See [Export and import](#export-and-import).
- **Your data is encrypted and yours.** Workspace content is encrypted at rest. On **Pro** and
  **Max**, your bots run on **your own private, isolated cloud computer, on 24/7**, that only you use.

<table>
  <tr>
    <td align="center" width="50%"><img src="./docs/images/cloud-providers.png" width="420" alt="Krypton Cloud Providers settings: Krypton AI credits first, then ChatGPT and Claude subscriptions and a DeepSeek API key, each with its usage meter"></td>
    <td align="center" width="50%"><img src="./docs/images/cloud-app-catalog.png" width="420" alt="Krypton Cloud app catalog: integrations grouped by category, such as Linear, Asana, Gmail and SendGrid, each with a Connect button"></td>
  </tr>
  <tr>
    <td align="center"><sub>Krypton Cloud: model providers in fallback order, with Krypton credits</sub></td>
    <td align="center"><sub>Krypton Cloud: the one-click app catalog</sub></td>
  </tr>
</table>

**[Start free on Krypton Cloud →](https://krypton.bot/sign-up)**

## Krypton Cloud vs self-host

The same app, two ways to run it. Self-hosting is the full product with nothing locked.

|  | Self-host (this repo) | [Krypton Cloud](https://krypton.bot/sign-up) |
| --- | --- | --- |
| Price | Free, Apache-2.0 | Plans: Free, MCP, Pro, Max |
| Bots, chat, routines | ✓ | ✓ |
| Bot computers | Your hardware | Pro and Max (the Free plan has no cloud computer) |
| Skills catalog (free, no limits) | ✓ | ✓ |
| Bot Marketplace, with Chief to build your roster | ✓ | ✓ |
| Content encrypted at rest | ✓ (on by default) | ✓ |
| Export and import of a workspace | ✓ | ✓ (both directions) |
| Your own MCP servers and OpenAPI tools | ✓ unlimited | ✓ unlimited on every plan |
| Web, desktop (Windows, macOS, Linux) and mobile apps | Web app; build desktop and mobile yourself | ✓ official apps |
| Support via email and Discord | ✓ | ✓ |
| Servers, Docker, VMs to run | You run them | None, it is hosted |
| Private, isolated cloud computer, on 24/7 | Your own hardware | ✓ Pro and Max, only you use it |
| Built-in Supermemory per workspace | Runs on your server | ✓ managed |
| App catalog | ✓ open-source catalog, no limits ([see below](#apps-open-source-vs-krypton-cloud)) | ✓ open-source catalog plus Krypton Cloud's 83 apps (Free plan: open-source apps, 500 catalog calls a month) |
| Krypton credits for model usage | Bring your own model keys | ✓ monthly credits on Free, Pro and Max; add more any time |
| Plans, usage meters, billing | – | ✓ |
| Updates | You merge and deploy | Automatic |

## Apps: open-source vs Krypton Cloud

**In this repo (free, no limits):**

- **Open-source app catalog.** Hundreds of apps from the public
  [Cursor](https://github.com/cursor/plugins) and [xAI](https://github.com/xai-org/plugin-marketplace)
  plugin registries, loaded live, so new apps appear without an update. Examples: Gmail, Google Drive,
  Google Calendar, Outlook, Teams, GitHub, Salesforce, HubSpot, Zendesk, Shopify, QuickBooks, Xero,
  Trello and Zoom.
- **Local programs.** Apps that run on the bot's own computer, such as the Shopify Dev MCP.
- **Your own tools.** Any remote MCP server or OpenAPI tool, plus Composio and Pipedream Connect.

**Krypton Cloud's own catalog has 83 one-click apps** that connect through krypton.bot. When the
open-source catalog already has the same brand (for example Gmail or PayPal), self-host connects that
one; the rest show here as cards that link to Krypton Cloud:

| Category | Apps |
| --- | --- |
| Marketing and ads | Meta Ads, Google Ads, ActiveCampaign, Typefully |
| Finance and crypto | Binance, Polymarket, CoinGecko, CoinMarketCap, DexScreener, Etherscan, Holded, Open Weather Map, SolScan, Stripe, PayPal |
| Email and messaging | X, Gmail, Feishu, OneSignal, Resend, SendGrid, Ultra Msg |
| Design, media and voice | Canva, Higgsfield, All-Images, Eleven Labs, Figma, LMNT, Replicate, Miro, Webflow |
| Productivity and project management | Accredible, Aero workflow, Agent Mail, AIDBASE, APALEO, ASANA, Cal.com, Coda, Cognito Forms, Dify, Fireflies, Rocketlane, Rossum, Tines, Wrike, Linear, Jira & Confluence, monday.com, Dropbox, ClickUp |
| Search, scraping and data | Airtable, Akkio, Anchor Browser, arXiv, Baidu Map, Brave Search, Browserbase, Exa AI, Firecrawl, Google MAPS, Linkup, Mem0, Notte.cc, PostHog, RocketReach, Scrapybara, SerpApi, Steel.dev, Supabase API, Tavily, ZenRows |
| HR | Breezy HR, Factorial HR, GoCo |
| Developer and cloud | Cloudflare, Daytona.io, E2B, Netlify, Render, Sentry, Vercel |
| Sales and CRM | OnePageCRM |

Google Ads and Meta Ads are not on the Krypton Cloud Free plan.

## Features

**Agents and computers**
- **Computer-use agents.** Each bot works on a full Linux desktop with Chromium, a terminal and a
  file system. It can browse the web, fill in forms, run commands and edit documents.
- **Watch or take control.** Open any bot's live screen, follow along, and take over the mouse and
  keyboard whenever you want to step in.
- **Private or shared computers.** Give a bot its own isolated computer, or let a group of bots share
  a team computer.
- **Parallel work.** Many bots run at once, delegate to peer bots, and start short-lived subagents
  for side tasks.

**Teammates that last**
- **Persistent teammates.** Bots keep their own conversations, memory, routines and history, so work
  carries over from one day to the next.
- **Routines.** Schedule recurring jobs such as a morning inbox sweep or an hourly report.
- **Built-in memory.** Semantic recall through a private Supermemory server that runs next to
  Krypton, so memories never leave your server. See [Built-in memory](#built-in-memory).
- **Bot Marketplace.** Start from ready-made bots such as a researcher, an inbox assistant or a
  developer. Chief comes first: a manager bot that creates and runs the rest of your roster.
- **Skills catalog.** A free catalog of skills your bots can use, with no limits.

**Connect and customize**
- **Bring your own model.** Sign in with OpenAI or Claude, or connect other providers. On Krypton
  Cloud you can use Krypton credits instead.
- **Integrations.** Connect apps through Composio or Pipedream Connect, or add any remote MCP server
  or OpenAPI tool.
- **Voice.** Talk to a bot, dictate, or have replies read aloud with ElevenLabs, OpenAI, Cartesia or
  Fish Audio, or a Mac server's installed voices.

**Apps and safety**
- **Web, desktop and mobile.** One account across the web app, the Electron desktop app (Windows,
  macOS, Linux) and the Expo mobile app (iPhone and Android). The web interface is available in
  fifteen languages.
- **Encrypted at rest.** Messages, memory and files are encrypted before they reach the database or
  disk. See [Content encryption](./docs/content-encryption.md).
- **Export and import.** Take your workspace with you. See [Export and import](#export-and-import).

## How it works

1. **Create a bot**, or pick one from the Bot Marketplace, and describe its job, for example "keep
   my inbox at zero" or "research these leads".
2. **Give it a task** in chat or on a schedule. The bot plans the work and uses its own computer to
   carry it out.
3. **Review the result.** The bot reports back, asks when it needs a decision, and keeps what it
   learned for next time.

## Export and import

**Settings → Export & import** downloads your Krypton data as one portable archive and brings it
back in, on the same server or another one. It works between the open-source edition and Krypton
Cloud in both directions (self-host to Cloud, Cloud to self-host) and between two Cloud accounts.

- Export a whole account, chosen workspaces or chosen bots, in full or incrementally.
- An import shows a preview first, then runs in the background with live progress and a list of
  anything that needs fixing, which you can retry.
- Secrets are never included; MCP servers come in disabled until you re-enter their keys. Billing, plans, sessions and devices are never exported. Cloud-only
  items are left out when you move to self-host.

The details are in the [export and import specification](./docs/export-import-spec.md).

## Built-in memory

Every bot keeps a `MEMORY.md` it can read and edit. On top of that, Krypton recalls past facts by
meaning through [Supermemory](https://supermemory.ai):

- **Private by default.** Every self-hosted Krypton server runs Supermemory's self-host server
  inside the same machine. Memories stay on that server, no model or API key is needed, and each
  bot's memories are kept separate.
- **Connected out of the box.** Installs connect it through the regular memory settings, so
  **Settings → Memory** shows Supermemory in Local mode from day one, next to each bot's
  `MEMORY.md`. You can still switch to Supermemory Cloud or Serenity there.
- **Your memory everywhere.** The same memory is available from Claude, Cursor or any MCP client
  at `/memory/mcp`, and from any Supermemory SDK at `/memory`, protected by the server's key.
- **Pinned and verified.** The server image is checksum-verified and pinned like every other
  image; see the [self-hosting guide](./docs/self-host.md#built-in-memory-supermemory).

The built-in server is Supermemory's free self-host edition (closed source, up to 10,000
documents per server). On Krypton Cloud, memory is managed for you, one Supermemory space per
workspace.

## Self-host quick start

Krypton runs on a Linux server with Docker, ideally inside a dedicated KVM virtual machine. You need
Docker Engine 26 or newer with the Compose plugin, curl and OpenSSL, and a model (a provider key, a
connection added in the app, or a model server you run).

```bash
mkdir -p krypton && cd krypton &&
# Use a download base pinned to a reviewed commit of this repository.
export KRYPTON_DOWNLOAD_BASE=https://raw.githubusercontent.com/kryptonbothq/kryptonbot/<reviewed-fork-commit>/infra/compose
curl -fsSLO "$KRYPTON_DOWNLOAD_BASE/install-images.sh" &&
bash install-images.sh
```

The installer creates `.env` with random secrets, then pulls and starts the images. The
[self-hosting guide](./docs/self-host.md) covers the owner account, model and computer providers,
memory, backups and updates. You run the servers, keep them updated and connect your own apps.

Rather not run servers? [Krypton Cloud](https://krypton.bot/sign-up) is the same app, ready in
seconds.

## Apps

| Official apps (Krypton Cloud) | Self-host |
| --- | --- |
| **iPhone:** [App Store](https://apps.apple.com/us/app/krypton-bot-ai-agents/id6828054375) | **Web:** the full web app on your own server, which also works in a phone browser |
| **Android:** Google Play, coming soon | **Desktop:** build the open-source flavor in `apps/desktop` and point it at your server. See the [desktop guide](./docs/desktop-app.md). |
| **Desktop** (Windows, macOS, Linux): [krypton.bot/download](https://krypton.bot/download) | **Mobile:** build the self-host app in `apps/mobile`, point it at your server and bring your own push keys (Expo, Firebase, Apple). See the [mobile guide](./docs/mobile.md). |
| Sign in and go. Push notifications, and the desktop app running commands on your own computer, work out of the box. | |

The official apps connect to krypton.bot only. **Move to Cloud any time:** export your data from your
server in **Settings → Export & import** and import it into Krypton Cloud. See
[Export and import](#export-and-import).

## What's new in Krypton

- **Hardened isolation.** Built to run inside a dedicated KVM virtual machine with locked-down
  networking: bot computers reach the internet, but not private networks, the host or cloud
  metadata services.
- **Owner-only access.** One owner account is created at install time, public sign-up stays closed,
  and sessions use Secure, HttpOnly cookies.
- **Reliability fixes.** Desktop actions on isolated computers work straight away instead of timing
  out until someone opens the screen.
- **Pinned, reviewed builds.** Deployments use digest-pinned app and computer images, never a moving
  tag.
- **Measured performance.** Built-in acceptance tooling measures desktop start time, input latency
  and multi-computer load before each rollout.
- **Built-in memory.** A private Supermemory server ships with every install, connected through
  the standard memory settings and reachable from Claude or any MCP client.
- **Server operations.** An optional, audited SSH gate lets your bots work on the servers you
  manage through the standard MCP settings. The key never enters a bot's computer.
- **Always current.** Merged with the latest upstream release, using a documented rename and merge
  process.

## Built with

TypeScript, React 19, Vite, Tailwind CSS, Hono, oRPC, PostgreSQL, Prisma, Better Auth, Graphile
Worker, the Pi agent runtime, Docker, KVM, Electron and Expo.

## FAQ

**What is a computer-use agent?**
An AI agent that operates a computer the way a person does: it reads the screen, moves the mouse,
types, and uses ordinary apps and websites instead of being limited to APIs.

**Is Krypton open source?**
Yes. Krypton is licensed under Apache-2.0, and the upstream copyright and attribution are kept in
[NOTICE](./NOTICE).

**Is the self-hosted version limited?**
No. This repository is the same app that runs Krypton Cloud. The cloud adds hosting and managed
services (your own private, isolated cloud computers, on 24/7, managed memory, the app catalog, plans and
support), not features held back from self-hosters.

**Can I move between Cloud and self-host?**
Yes. Use **Settings → Export & import**. It works in both directions. See
[Export and import](#export-and-import).

**Where do I get help?**
Join our [Discord community](https://discord.gg/x455QKke2M), visit
[krypton.bot/support](https://krypton.bot/support), or use **Support** in the app's profile menu. Bugs
and feature requests are welcome as GitHub issues.

## Documentation

Chinese guides cover [self-hosting](./docs/zh-CN/self-host.md), [models](./docs/zh-CN/self-host-models.md),
[backups](./docs/zh-CN/self-host-backups.md), [upgrading](./docs/zh-CN/self-host-upgrading.md), and
[restricted networks](./docs/zh-CN/self-host-restricted-network.md).

- [Self-hosting](./docs/self-host.md)
- [Export and import](./docs/export-import-spec.md)
- [Desktop app](./docs/desktop-app.md)
- [Mobile app (self-host)](./docs/mobile.md)
- [Self-host configuration](./docs/self-host-configuration.md)
- [Self-host secrets](./docs/self-host-secrets.md)
- [Sign-in and accounts](./docs/self-host-accounts.md)
- [Models](./docs/self-host-models.md)
- [Tools and integrations](./docs/self-host-integrations.md)
- [Credential proxy for bot shells](./docs/self-host-credential-proxy.md)
- [Computer providers](./docs/self-host-sandbox-providers.md)
- [Docker computers](./docs/self-host-docker-computers.md)
- [Kubernetes / k3s installation](./docs/self-host-kubernetes.md) ([한국어](./docs/ko-KR/self-host-kubernetes.md))
- [Storage and encryption](./docs/self-host-storage.md)
- [Production deployment](./docs/self-host-production.md)
- [Backup and restore](./docs/self-host-backups.md)
- [Upgrading](./docs/self-host-upgrading.md)
- [Logs and monitoring](./docs/self-host-observability.md)
- [Audit log](./docs/self-host-audit-log.md)
- [Apps and clients](./docs/self-host-clients.md)
- [Billing](./docs/self-host-billing.md)
- [Computer runtime and isolation](./docs/computer-runtime.md)
- [Content encryption at rest](./docs/content-encryption.md)
- [Upstream maintenance](./docs/upstream-maintenance.md)
- [Public and cloud repositories](./docs/cloud-repo.md)
- [Contributing](./CONTRIBUTING.md)

## Community and support

Join the [Krypton Bot Discord community](https://discord.gg/x455QKke2M), visit
[krypton.bot/support](https://krypton.bot/support) or email support@krypton.bot, or open a GitHub
issue for bugs and feature requests. Please report vulnerabilities as described in
[SECURITY.md](./SECURITY.md) rather than in a public issue.

## License

Krypton is licensed under the [Apache License 2.0](./LICENSE). Upstream copyright and attribution are
kept in [NOTICE](./NOTICE), and every fork change is listed in
[docs/fork-modifications.json](./docs/fork-modifications.json).
