// Krypton fork, October 2026: curated Mailbux skills. Our own text; every tool name comes from
// infra/mailbux/mailbox.mjs (JMAP on the mail gateway).
type CuratedSkill = { name: string; description: string; body: string };

export const SKILLS = [
  {
    name: "mailbux-inbox-triage",
    description: "Sort a Mailbux inbox into reply, read later and done, one line each.",
    body: `1. If more than one mailbox is connected, mailbux_list_accounts and ask which one (or do each in turn).
2. mailbux_search with mailbox "inbox", unread true and after set to three days ago (ask if the user wants another window).
3. mailbux_read_email for anything the subject and preview do not make clear. Reading does not mark mail read.
4. Put each email in one group: needs a reply, read later, done. Newsletters, receipts and notifications are usually read later or done.
5. Show the groups, newest first: sender, subject, one-line summary.
6. Only after the user approves: mailbux_move to "archive" for the done group (or mailbux_mark read true when there is no Archive), mailbux_label with add_keywords ["read-later"] for the read-later group. Report how many changed.

Never use mailbux_trash in this skill.`,
  },
  {
    name: "mailbux-reply-drafts",
    description: "Draft short replies to waiting Mailbux emails for the user to check.",
    body: `1. mailbux_search with mailbox "inbox", unread true (or the emails the user names).
2. mailbux_read_thread on each to see what was already said, then mailbux_read_email on the newest message.
3. Skip automatic mail and anything that needs facts you do not have; list those for the user instead.
4. Draft a short, polite reply in the email's language with mailbux_create_draft, using reply_to so it stays in the thread.
5. List the drafts: recipient, subject, first line.

Send only the drafts the user approves, one mailbux_send each with draft_id. Never send unapproved mail.`,
  },
  {
    name: "mailbux-follow-ups",
    description: "Find sent Mailbux mail with no reply and draft follow-ups.",
    body: `1. mailbux_search with mailbox "sent", after 14 days ago and before 3 days ago.
2. For each, mailbux_read_thread on its thread_id and skip threads where someone answered after the user's email.
3. Skip automatic mail and threads the user closed themselves ("thanks, all done").
4. Draft a short follow-up with mailbux_create_draft and reply_to set to the user's sent email.
5. List the drafts (recipient, subject, first line).

Send only what the user approves, with mailbux_send and the draft_id.`,
  },
  {
    name: "mailbux-daily-digest",
    description: "Morning digest of the last day of Mailbux mail and replies owed.",
    body: `Read only.

1. mailbux_list_recent with mailbox "inbox" and limit 50, and keep the last 24 hours.
2. Skip automated senders (no-reply, notifications) unless they carry an invoice, a payment problem or a deadline.
3. mailbux_read_email on the rest (max_chars 2000 is enough).
4. Write the digest: important messages (sender, one line), dates and deadlines mentioned, replies the user owes.

Keep it under 15 lines. With several mailboxes, one short block per address from mailbux_list_accounts.`,
  },
] as const satisfies readonly CuratedSkill[];
