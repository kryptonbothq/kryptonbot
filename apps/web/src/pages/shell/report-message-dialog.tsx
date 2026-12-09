// Krypton fork, October 2026 (store review, App Store 1.2 / Google Play AI-generated content):
// "Report" on a bot reply opens this dialog. Pick a reason, add an optional note, Send. Only the
// message id, reason and note go to the server (threads.report); the reply's text never does.
import type { KryptonMessageReportReason } from "@krypton/contracts";
import { KRYPTON_MESSAGE_REPORT_NOTE_MAX } from "@krypton/contracts";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  RadioGroup,
  RadioGroupItem,
  Textarea,
  toast,
} from "@krypton/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useId, useState } from "react";
import type { ArtifactTarget } from "../../lib/pages/artifact-open";
import { rpc } from "../../lib/query/rpc";
import { errorText } from "../../lib/query/user-error";

export function ReportMessageDialog({
  messageId,
  target,
  open,
  onOpenChange,
  report = (input) => rpc.threads.report(input),
}: {
  messageId: string;
  target: ArtifactTarget;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  report?: (input: Parameters<typeof rpc.threads.report>[0]) => Promise<unknown>;
}) {
  const { t } = useLingui();
  const reasonLabel = useId();
  const noteId = useId();
  const [reason, setReason] = useState<KryptonMessageReportReason | null>(null);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reasons: { id: KryptonMessageReportReason; label: string }[] = [
    { id: "harmful", label: t`Harmful or offensive` },
    { id: "inaccurate", label: t`Inaccurate` },
    { id: "other", label: t`Other` },
  ];

  function close(next: boolean) {
    if (sending) return;
    if (!next) {
      setReason(null);
      setNote("");
      setError(null);
    }
    onOpenChange(next);
  }

  async function send() {
    if (!reason || sending) return;
    setSending(true);
    setError(null);
    try {
      await report({
        ...target,
        messageId,
        reason,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      setSending(false);
      close(false);
      toast.success(t`Thanks for reporting. We'll review this reply.`);
    } catch (err) {
      setError(errorText(err, t`Could not send your report. Try again.`));
      setSending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent data-testid="report-message-dialog">
        <DialogHeader>
          <DialogTitle>
            <Trans>Report reply</Trans>
          </DialogTitle>
          <DialogDescription>
            <Trans>
              Reports help us improve the bots. The reply's text is not sent with your report.
            </Trans>
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <p id={reasonLabel} className="text-body text-foreground/75">
            <Trans>What's wrong with this reply?</Trans>
          </p>
          <RadioGroup
            aria-labelledby={reasonLabel}
            value={reason ?? ""}
            onValueChange={(value) => setReason(value as KryptonMessageReportReason)}
          >
            {reasons.map((item) => (
              // biome-ignore lint/a11y/noLabelWithoutControl: the wrapped RadioGroupItem is the control.
              <label
                key={item.id}
                className="flex cursor-pointer items-center gap-3 rounded-lg border border-border p-3 hover:bg-accent/50"
              >
                <RadioGroupItem value={item.id} data-testid={`report-reason-${item.id}`} />
                <span className="text-body text-foreground">{item.label}</span>
              </label>
            ))}
          </RadioGroup>
        </div>
        <div className="space-y-2">
          <label htmlFor={noteId} className="block text-body text-foreground/75">
            <Trans>Add a note (optional)</Trans>
          </label>
          <Textarea
            id={noteId}
            data-testid="report-note"
            value={note}
            maxLength={KRYPTON_MESSAGE_REPORT_NOTE_MAX}
            placeholder={t`Tell us more`}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
        {error ? (
          <p role="alert" className="text-body text-destructive">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" disabled={sending} onClick={() => close(false)}>
            <Trans>Cancel</Trans>
          </Button>
          <Button
            data-testid="report-send"
            disabled={!reason || sending}
            onClick={() => void send()}
          >
            <Trans>Send</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
