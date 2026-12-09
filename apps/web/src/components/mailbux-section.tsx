// Added for the Krypton fork, November 2026: the Mailbux rows in Integrations Mailbux
// connects the member's own mailboxes with an app password; the Mailbux Management API connects
// their own Mailbux account with a management token. Each row opens its form under it.
import { Trans } from "@lingui/react/macro";
import type { ReactNode } from "react";
import { useState } from "react";
import { PluginLogo, ROW_HOVER } from "./integrations/plugin-marketplace";
import { KryptonMailbuxAction, KryptonMailbuxForm } from "./krypton-mailbux-connect";
import { MailboxManagementAction, MailboxManagementForm } from "./mailbux-management-connect";

const MAILBUX_LOGO = "/catalog-icons/vendor/mailbux.png";
const TERMS = ["mailbux", "mail", "email", "mailbox", "inbox", "jmap", "domain"];

/** Does an Integrations search or category chip list the Mailbux rows? */
export const mailbuxListed = (query: string, category: string | null) => {
  const needle = query.trim().toLowerCase();
  return (
    (!category || category === "productivity") &&
    (!needle || TERMS.some((term) => term.startsWith(needle) || needle.startsWith(term)))
  );
};

function Row({
  id,
  name,
  description,
  action,
}: {
  id: string;
  name: string;
  description: ReactNode;
  action: ReactNode;
}) {
  return (
    <div
      data-testid={`app-${id}`}
      className={`flex min-w-0 items-center gap-3 rounded-xl px-2.5 py-2 ${ROW_HOVER}`}
    >
      <PluginLogo name={name} logo={MAILBUX_LOGO} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body-lg font-medium text-foreground" dir="ltr">
          {name}
        </span>
        <span className="block truncate text-body-sm text-muted-foreground" dir="auto">
          {description}
        </span>
      </span>
      <div className="w-28 shrink-0">{action}</div>
    </div>
  );
}

const MAILBOX = { id: "mailbux", name: "Mailbux" };
const MANAGEMENT = { id: "mailbux-management", name: "Mailbux Management API" };

export function MailbuxSection({ query, category }: { query: string; category: string | null }) {
  const [open, setOpen] = useState<"mailbox" | "management" | null>(null);
  if (!mailbuxListed(query, category)) return null;
  const close = () => setOpen(null);
  return (
    <section data-testid="mailbux-section" className="mt-2">
      <Row
        id={MAILBOX.id}
        name={MAILBOX.name}
        description={
          <Trans>Real business mailboxes for your bots: read, search, draft and send.</Trans>
        }
        action={<KryptonMailbuxAction app={MAILBOX} onConnect={() => setOpen("mailbox")} />}
      />
      {open === "mailbox" ? (
        <KryptonMailbuxForm app={MAILBOX} onDone={close} onCancel={close} />
      ) : null}
      <Row
        id={MANAGEMENT.id}
        name={MANAGEMENT.name}
        description={
          <Trans>
            Let your bots create and manage mailboxes and domains on your Mailbux account.
          </Trans>
        }
        action={
          <MailboxManagementAction app={MANAGEMENT} onConnect={() => setOpen("management")} />
        }
      />
      {open === "management" ? (
        <MailboxManagementForm app={MANAGEMENT} onDone={close} onCancel={close} />
      ) : null}
    </section>
  );
}
