// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import type { CollectionField } from "@krypton/contracts";
import { localDayOfIso } from "@krypton/core";

export function groupsOf(field: CollectionField, value: unknown): string[] {
  if (value === undefined || value === null || value === "") return ["(empty)"];
  if (Array.isArray(value) && value.length === 0) return ["(empty)"];
  if (field.type === "date") return [(localDayOfIso(String(value)) ?? String(value)).slice(0, 7)];
  const label = (item: unknown) =>
    field.options?.find((option) => option.id === item)?.label ?? String(item);
  return Array.isArray(value) ? [...new Set(value.map(label))] : [label(value)];
}
