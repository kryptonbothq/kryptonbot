// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { CRON_FREQ_LABELS, CRON_FREQS } from "@krypton/core";
import { expect, test } from "vitest";
import { cronFreqLabel } from "./cron";

test("each frequency label is core's wording, which native clients show", () => {
  expect(CRON_FREQS.map(cronFreqLabel)).toEqual(CRON_FREQS.map((freq) => CRON_FREQ_LABELS[freq]));
});
