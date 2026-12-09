// Krypton fork, October 2026 (store review, App Store 1.2 / Google Play AI-generated content):
// a person reports a bot reply from the message menu. Only the reason and an optional short note
// travel; the server keeps the message id, bot and workspace, never the reply's text.
import * as z from "zod";

export const KRYPTON_MESSAGE_REPORT_REASONS = ["harmful", "inaccurate", "other"] as const;
export type KryptonMessageReportReason = (typeof KRYPTON_MESSAGE_REPORT_REASONS)[number];
export const KRYPTON_MESSAGE_REPORT_NOTE_MAX = 500;

export const KryptonMessageReportFieldsSchema = z.object({
  messageId: z.string().min(1).max(64),
  reason: z.enum(KRYPTON_MESSAGE_REPORT_REASONS),
  note: z.string().trim().max(KRYPTON_MESSAGE_REPORT_NOTE_MAX).optional(),
});
export type KryptonMessageReportFields = z.infer<typeof KryptonMessageReportFieldsSchema>;
