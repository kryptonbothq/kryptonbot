// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { MAX_MODEL_CONNECTION_LABEL } from "@krypton/contracts";
import { expect, it } from "vitest";
import { renameLabel } from "./rename-label";

it("keeps only complete characters when trimming a provider rename to fit", () => {
  const prefix = "x".repeat(MAX_MODEL_CONNECTION_LABEL - 1);
  expect(renameLabel(` ${prefix}😀 `)).toBe(prefix);
  expect(renameLabel(`${prefix.slice(1)}😀`)).toBe(`${prefix.slice(1)}😀`);
});
