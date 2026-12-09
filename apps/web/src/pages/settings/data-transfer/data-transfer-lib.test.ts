import type { DataTransferJob } from "@krypton/contracts";
import {
  DATA_TRANSFER_ENTITY_KINDS,
  DATA_TRANSFER_REASONS,
  DataTransferFixActionSchema,
  DataTransferStatusSchema,
} from "@krypton/contracts";
import { i18n } from "@lingui/core";
import { describe, expect, it, vi } from "vitest";

// Macros are compiled only under the web app's own config; elsewhere they run as plain templates.
const template = vi.hoisted(
  () =>
    (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, index) => text + part + (values[index] ?? ""), ""),
);
vi.mock("@lingui/core/macro", () => ({ t: template }));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: template }),
  Trans: ({ children }: { children: unknown }) => children,
}));
vi.mock("../../../lib/query/rpc", () => ({ rpc: {}, withSpaceHeaders: () => new Headers() }));

import {
  checkArchiveFile,
  daysLeft,
  entityLabel,
  fixButtonLabel,
  fixHref,
  fixLabel,
  isTerminal,
  nextPollDelay,
  POLL_MAX_MS,
  POLL_MIN_MS,
  phaseText,
  reasonText,
  refusalText,
  statusText,
} from "./data-transfer-lib";
import { stepFor } from "./ImportWizard";

// English source strings: no catalog, so each message falls back to its source text.
i18n.loadAndActivate({ locale: "en", messages: {} });

function job(overrides: Partial<DataTransferJob> = {}): DataTransferJob {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    kind: "import",
    status: "running",
    scopeLabel: "Everything",
    createdAt: new Date(0).toISOString(),
    finishedAt: null,
    expiresAt: null,
    archiveBytes: null,
    fileName: null,
    incremental: false,
    parentJobId: null,
    progress: { phase: "bots", percent: 40, byEntity: {} },
    totals: {},
    canDownload: false,
    canRetry: false,
    canCancel: true,
    canResume: false,
    canExtend: false,
    error: null,
    ...overrides,
  };
}

describe("polling", () => {
  it("resets to the fast rate on change and backs off to the cap otherwise", () => {
    expect(nextPollDelay(POLL_MAX_MS, true)).toBe(POLL_MIN_MS);
    let delay = POLL_MIN_MS;
    for (let i = 0; i < 10; i += 1) delay = nextPollDelay(delay, false);
    expect(delay).toBe(POLL_MAX_MS);
    expect(nextPollDelay(POLL_MIN_MS, false)).toBe(3_000);
  });

  it("stops on terminal states only", () => {
    expect(isTerminal(job({ status: "completed" }))).toBe(true);
    expect(isTerminal(job({ status: "failed" }))).toBe(true);
    expect(isTerminal(job({ status: "running" }))).toBe(false);
    expect(isTerminal(job({ status: "awaiting_confirm" }))).toBe(false);
    expect(isTerminal(null)).toBe(false);
  });
});

describe("stepFor", () => {
  it("maps server status to the wizard step", () => {
    expect(stepFor(null, false)).toBe("upload");
    expect(stepFor(job({ status: "validating" }), false)).toBe("upload");
    expect(stepFor(job({ status: "awaiting_confirm" }), false)).toBe("review");
    expect(stepFor(job({ status: "awaiting_confirm" }), true)).toBe("options");
    expect(stepFor(job({ status: "running" }), true)).toBe("run");
    expect(stepFor(job({ status: "cancelling" }), true)).toBe("run");
    expect(stepFor(job({ status: "completed_with_issues" }), true)).toBe("summary");
  });

  it("sends a refused file back to upload but keeps a failed run on the summary", () => {
    expect(stepFor(job({ status: "failed" }), false)).toBe("upload");
    const ran = job({
      status: "failed",
      progress: {
        phase: "bots",
        percent: 10,
        byEntity: { workspaces: { total: 1, done: 1, failed: 0, skipped: 0, needsSetup: 0 } },
      },
    });
    expect(stepFor(ran, true)).toBe("summary");
  });
});

describe("checkArchiveFile", () => {
  const file = (bytes: number[], name = "x.zip") => new File([new Uint8Array(bytes)], name);
  it("accepts a zip and refuses empty, oversized and non-zip files", async () => {
    expect(await checkArchiveFile(file([0x50, 0x4b, 0x03, 0x04, 0]), 100)).toBe("ok");
    expect(await checkArchiveFile(file([]), 100)).toBe("empty");
    expect(await checkArchiveFile(file([0x50, 0x4b, 0x03, 0x04, 0]), 3)).toBe("too_large");
    expect(await checkArchiveFile(file([0x52, 0x4b, 0x5a, 0x41, 1]), 100)).toBe("not_zip");
  });
});

describe("labels", () => {
  it("has text for every entity, reason, fix and status", () => {
    for (const kind of DATA_TRANSFER_ENTITY_KINDS) {
      expect(entityLabel(kind)).toBeTruthy();
      expect(phaseText(kind)).toContain(entityLabel(kind).toLowerCase());
    }
    for (const reason of Object.keys(
      DATA_TRANSFER_REASONS,
    ) as (keyof typeof DATA_TRANSFER_REASONS)[])
      expect(reasonText(reason)).toBeTruthy();
    for (const fix of DataTransferFixActionSchema.options) {
      expect(fixLabel(fix, 3)).toContain("3");
      expect(fixButtonLabel(fix)).toBeTruthy();
    }
    for (const status of DataTransferStatusSchema.options)
      expect(statusText(job({ status }))).toBeTruthy();
    expect(phaseText("anything-new")).toBe("Starting…");
  });

  it("counts every issue kind in the summary status", () => {
    const text = statusText(
      job({
        status: "completed_with_issues",
        totals: { failed: 1, needs_setup: 2, over_plan_limit: 3 },
      }),
    );
    expect(text).toBe("6 need attention");
  });

  it("links fixes only to known in-app places", () => {
    for (const fix of DataTransferFixActionSchema.options) {
      const href = fixHref(fix);
      if (href !== null) expect(href.startsWith("?")).toBe(true);
    }
    expect(fixHref("retry")).toBeNull();
  });

  it("explains known refusals and passes others through", () => {
    expect(refusalText("unsupported_version", "x")).toMatch(/newer Krypton/);
    expect(refusalText("something_else", "server text")).toBe("server text");
  });
});

describe("daysLeft", () => {
  it("rounds up and never goes negative", () => {
    const now = Date.parse("2026-01-01T00:00:00Z");
    expect(daysLeft(null, now)).toBeNull();
    expect(daysLeft("2026-01-02T01:00:00Z", now)).toBe(2);
    expect(daysLeft("2025-12-01T00:00:00Z", now)).toBe(0);
  });
});
