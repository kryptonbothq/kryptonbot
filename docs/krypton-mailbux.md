<!-- Added for the Krypton fork, November 2026. -->
# Mailbux and the Mailbux Management API

Both apps are in every edition and on every plan. They are the customer's
own Mailbux account, so nothing is metered.

| App | Customer provides | Bots get |
|---|---|---|
| Mailbux | up to 10 mailbox addresses, each with its app password | read, search, label, draft, send |
| Mailbux Management API | one management token (Mailbux dashboard, service, Manage, API) | domains, mailboxes, aliases, forwarding, quotas, app passwords, DKIM, mailing lists; `mailbux_admin_create_bot_mailbox` |

Mailbux's own Free plan has no API keys (`403 api_unavailable`): the management token needs a paid
or lifetime-deal Mailbux plan. API reference: https://mailbux.com/management-api.

## How it runs

- Code: `infra/mailbux/` (`mailbox.mjs`, `management.mjs`, `server.mjs`).
- Self-host: add `infra/compose/docker-compose.mailbux.yml` to your compose files. The api and worker
  reach the service `krypton-mailbux-gateway` by name.
- `KRYPTON_MAILBUX_ENABLED=false` switches both apps off; unset means on.
- The api holds both secrets, encrypted, on the member's own MCP rows
  (`krypton-mailbux`, `krypton-mailbux-management`). The token is never returned or shown again.
- `create_bot_mailbox` makes the mailbox and an app password on the gateway and posts them to
  `POST /api/v1/krypton/mailbux-management/attach` (authorised by the member's own stored
  credential, `KRYPTON_API_INTERNAL_URL` on the gateway). The api re-checks the 10-mailbox cap, logs
  in once with the app password and saves it on that member's Mailbux row. The app password never
  reaches the model.
- Always ask a person, in every approval mode (also under Never ask, and refused on the workspace-key
  MCP endpoint): the six `mailbux_admin_delete_*` tools, and the writes that can send mail somewhere
  else or hand over a mailbox: `create_forwarder`, `replace_forwarder`, `update_domain` (catch-all),
  `update_mailbox` (aliases), `create_mailing_list`, `update_mailing_list`, `set_mailbox_suspended`
  and `attach_mailbox`. The list lives in `ALWAYS_ASK_TOOL_NAMES` (`management.mjs`) and
  `packages/core/src/action-approval.ts`; a test keeps them equal.
- There is no tool to set a mailbox password: it would sit in run history. Bots get app passwords.
- Every change writes one `audit` line on the gateway (workspace, member, tool, target id; no secret).
- `/api/v1/krypton/mailbux-management/attach` is for the gateway only. It is rate limited before any
  lookup, and the stored credential carries a random nonce. Block that path at your public proxy and
  let only the gateway reach it.
- Mailbux key scopes: `mail:native` for everything except forwarders (`forwarders:read`,
  `forwarders:write`).

## Tests

`node --test infra/mailbux/*.test.mjs` (fake Mailbux, no real calls).
