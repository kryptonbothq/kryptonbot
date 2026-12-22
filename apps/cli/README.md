# Krypton CLI

Chat with your [Krypton](https://krypton.bot) bots and delegate tasks from a terminal or script.

## Install

Requires Node.js 24.24.0 or newer in the 24.x line, or Node.js 26.15.1 or newer.

```sh
npm install --global @krypton/cli
```

## Connect to Krypton

In Krypton, open **Settings → API keys** and create a key. Enter the key
when prompted. If you self-host, replace `https://app.krypton.bot` with your Krypton base URL.

```sh
krypton login --url https://app.krypton.bot
krypton bots
```

## Chat and delegate tasks

Use a bot's exact name or the ID shown by `krypton bots`. The examples use a bot
named `Research`.

```sh
krypton chat Research "Summarize this week's release notes"
krypton task create Research "Compare these three vendors and report back"
krypton task get TASK_ID
krypton task wait TASK_ID
krypton task send TASK_ID "Include pricing in the comparison"
```

Replace `TASK_ID` with the ID printed by `krypton task create`. Add `--wait` to
`task create` or `task send` to wait in the same command. Add `--json` to bot,
chat, or task commands for machine-readable output. For scripts, set
`KRYPTON_URL` and `KRYPTON_API_KEY` to override the saved login.

Run `krypton --help` for command options. See the
[Krypton API documentation](https://github.com/kryptonbothq/kryptonbot/blob/main/docs/bot-api.md)
for more on authentication, tasks, and callbacks.
