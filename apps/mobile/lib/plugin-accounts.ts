// Krypton fork, November 2026: more than one account of an installed app (a second Stripe, a second
// Notion). Each account is its own sign-in or key with its own bots; removing one leaves the rest.
// The same rules as the web app page (apps/web/src/components/integrations/plugin-accounts.tsx).
import type { McpServer } from "@krypton/contracts";

/** What an account is called in the list: its own name, else the part after "app: ". */
export function accountName(server: McpServer, appName: string): string {
  if (server.accountLabel) return server.accountLabel;
  const prefix = `${appName}: `;
  return server.name.startsWith(prefix) ? server.name.slice(prefix.length) : server.name;
}

/** Remote connectors can take another account; stdio and the app's own managed rows cannot. */
export function canAddAccount(server: McpServer | undefined): boolean {
  return Boolean(
    server &&
      !server.managed &&
      server.endpoint &&
      (server.transport === "streamable_http" || server.transport === "sse"),
  );
}

/** The next free "Account N" name, so the form starts filled in. */
export function nextAccountLabel(names: string[]): string {
  const taken = new Set(names.map((name) => name.toLowerCase()));
  for (let n = names.length + 1; n < names.length + 20; n++)
    if (!taken.has(`account ${n}`)) return `Account ${n}`;
  return `Account ${names.length + 1}`;
}

/** The form is ready with a name and, for a connector that takes keys, every key typed. */
export function addAccountReady(
  label: string,
  keyNames: readonly string[],
  keys: Record<string, string>,
): boolean {
  return label.trim().length > 0 && keyNames.every((name) => Boolean(keys[name]?.trim()));
}
