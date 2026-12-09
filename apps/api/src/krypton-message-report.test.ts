// Added for the Krypton fork, November 2026: reporting a bot reply.
import { KryptonMessageReportFieldsSchema } from "@krypton/contracts";
import { describe, expect, it, vi } from "vitest";
import { reportKryptonMessage } from "./krypton-message-report.js";

const ACTOR = { userId: "user-1", spaceId: "space-1" };
const OWNERS = ["admin@krypton.test", "ops@krypton.test"];

function deps(message: { id: string; role: string; botId: string | null } | null) {
  return {
    prisma: {
      message: { findFirst: vi.fn(async () => message) },
      kryptonMessageReport: { create: vi.fn(async () => ({})) },
    },
    email: { describe: vi.fn(), send: vi.fn(async () => undefined) },
    adminEmails: OWNERS,
  } as never as Parameters<typeof reportKryptonMessage>[0] & {
    prisma: {
      message: { findFirst: ReturnType<typeof vi.fn> };
      kryptonMessageReport: { create: ReturnType<typeof vi.fn> };
    };
    email: { send: ReturnType<typeof vi.fn> };
  };
}

const BOT_REPLY = { id: "msg-1", role: "bot", botId: "bot-1" };
const always = () => true;

describe("reportKryptonMessage", () => {
  it("stores ids, reason and note, and emails every owner without the reply text", async () => {
    const d = deps(BOT_REPLY);
    await expect(
      reportKryptonMessage(
        d,
        ACTOR,
        "thread-1",
        { messageId: "msg-1", reason: "harmful", note: "  rude  " },
        always,
      ),
    ).resolves.toEqual({ ok: true });
    expect(d.prisma.message.findFirst).toHaveBeenCalledWith({
      where: { id: "msg-1", threadId: "thread-1" },
      select: { id: true, role: true, botId: true },
    });
    expect(d.prisma.kryptonMessageReport.create).toHaveBeenCalledWith({
      data: {
        userId: "user-1",
        spaceId: "space-1",
        threadId: "thread-1",
        messageId: "msg-1",
        botId: "bot-1",
        reason: "harmful",
        note: "rude",
      },
    });
    expect(d.email.send.mock.calls.map(([mail]) => mail.to)).toEqual([
      "admin@krypton.test",
      "ops@krypton.test",
    ]);
    const [mail] = d.email.send.mock.calls[0]!;
    expect(mail.subject).toBe("Reported bot reply: Harmful or offensive");
    expect(mail.text).toContain("Message: msg-1");
    expect(mail.text).toContain("Bot: bot-1");
    expect(mail.text).not.toContain("user-1");
  });

  it("refuses a message that is not a bot reply in this thread", async () => {
    for (const message of [null, { id: "msg-1", role: "user", botId: null }]) {
      const d = deps(message);
      await expect(
        reportKryptonMessage(d, ACTOR, "thread-1", { messageId: "msg-1", reason: "other" }, always),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect(d.prisma.kryptonMessageReport.create).not.toHaveBeenCalled();
    }
  });

  it("rate-limits per person", async () => {
    const d = deps(BOT_REPLY);
    await expect(
      reportKryptonMessage(
        d,
        ACTOR,
        "thread-1",
        { messageId: "msg-1", reason: "other" },
        () => false,
      ),
    ).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    expect(d.prisma.kryptonMessageReport.create).not.toHaveBeenCalled();
  });

  it("answers ok to a repeat report without a second email", async () => {
    const d = deps(BOT_REPLY);
    d.prisma.kryptonMessageReport.create.mockRejectedValueOnce(
      Object.assign(new Error("dup"), { code: "P2002" }),
    );
    await expect(
      reportKryptonMessage(d, ACTOR, "thread-1", { messageId: "msg-1", reason: "other" }, always),
    ).resolves.toEqual({ ok: true });
    expect(d.email.send).not.toHaveBeenCalled();
  });

  it("keeps the report when the email fails", async () => {
    const d = deps(BOT_REPLY);
    d.email.send.mockRejectedValue(new Error("smtp down"));
    await expect(
      reportKryptonMessage(
        d,
        ACTOR,
        "thread-1",
        { messageId: "msg-1", reason: "inaccurate" },
        always,
      ),
    ).resolves.toEqual({ ok: true });
    expect(d.prisma.kryptonMessageReport.create).toHaveBeenCalledOnce();
  });

  it("validates the input: known reasons and a short note", () => {
    expect(
      KryptonMessageReportFieldsSchema.safeParse({ messageId: "m", reason: "spam" }).success,
    ).toBe(false);
    expect(
      KryptonMessageReportFieldsSchema.safeParse({
        messageId: "m",
        reason: "other",
        note: "x".repeat(501),
      }).success,
    ).toBe(false);
    expect(
      KryptonMessageReportFieldsSchema.safeParse({ messageId: "m", reason: "other", note: "ok" })
        .success,
    ).toBe(true);
  });
});
