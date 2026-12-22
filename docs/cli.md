# CLI

The Krypton CLI lets you chat with bots and delegate tasks from your terminal.

## Install

Install
[`@krypton/cli` from npm](https://www.npmjs.com/package/@krypton/cli) with Node.js 24.24.0 or newer in the 24.x line, or Node.js 26.15.1 or newer.

```sh
npm install --global @krypton/cli
```

## Sign in

[Create an API key](./bot-api.md#api-keys), then enter it when prompted. The CLI saves
your URL and key. If you self-host, replace `https://app.krypton.bot` with your Krypton base URL.

```sh
krypton login --url https://app.krypton.bot
krypton bots
```

## Chat and run tasks

Replace `Research` with a bot name or ID from `krypton bots`.

```sh
krypton chat Research "What changed on our pricing page this week?"
krypton task create Research "Watch for new model releases and report daily" --wait
krypton task wait TASK_ID
krypton task send TASK_ID "Yes, post it"
```

Replace `TASK_ID` with the ID returned by `krypton task create`.

`KRYPTON_URL` and `KRYPTON_API_KEY` override the saved login. Add `--json` for machine-readable
output.

## Build from source

From a checkout of the repository, run:

```sh
pnpm install
pnpm --filter @krypton/cli build
alias krypton="node $PWD/apps/cli/dist/krypton.js"
```
