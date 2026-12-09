// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import type { PhoneCallFact, PhoneCallLine } from "@krypton/contracts";
import {
  PhoneCallFact as PhoneCallFactSchema,
  PhoneCallLine as PhoneCallLineSchema,
} from "@krypton/contracts";
import { readJsonColumn } from "@krypton/db";
import { z } from "zod";

export function readPhoneCallLines(call: { id: string; transcript: unknown }): PhoneCallLine[] {
  return readJsonColumn(
    z.array(PhoneCallLineSchema),
    call.transcript,
    { table: "phone_calls", column: "transcript", id: call.id },
    { fallback: [] },
  );
}

export function readPhoneCallFacts(call: { id: string; facts: unknown }): PhoneCallFact[] {
  return readJsonColumn(
    z.array(PhoneCallFactSchema),
    call.facts,
    { table: "phone_calls", column: "facts", id: call.id },
    { fallback: [] },
  );
}
