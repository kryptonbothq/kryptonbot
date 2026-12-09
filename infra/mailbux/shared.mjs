// Added for the Krypton fork, November 2026: helpers shared by the Mailbux gateway files.
import { toolText } from "../memory/gate/gate.mjs";

export { toolText };

/** Tool results stay small enough for a model to read. */
const MAX_RESULT_CHARS = 100_000;

export class ToolError extends Error {}

/** A JSON result, cut at MAX_RESULT_CHARS with a note so the model knows to narrow the query. */
export function toolJson(value) {
  const text = JSON.stringify(value);
  if (text.length <= MAX_RESULT_CHARS) return toolText(text);
  return toolText(
    `${text.slice(0, MAX_RESULT_CHARS)}\n[truncated: ask for fewer rows or fields, or use the next page]`,
  );
}

/** Per mailbox or token, in this process (one gateway container). */
export const LIMITS = {
  calls: { max: 120, windowMs: 60_000 },
  sends: { max: 30, windowMs: 3_600_000 },
  verify: { max: 5, windowMs: 60_000 },
  // Mailbux's own API allows 60 requests a minute per key; stay under it.
  admin: { max: 40, windowMs: 60_000 },
  attach: { max: 10, windowMs: 3_600_000 },
};

/** Fixed-window counters per key. ponytail: in memory, one gateway process. */
export function createLimiter(now = Date.now) {
  const windows = new Map();
  return (kind, key) => {
    const { max, windowMs } = LIMITS[kind];
    const id = `${kind}:${key}`;
    const at = now();
    const entry = windows.get(id);
    if (!entry || at - entry.start >= windowMs) {
      windows.set(id, { start: at, count: 1 });
      if (windows.size > 10_000)
        for (const [name, row] of windows) if (at - row.start >= windowMs) windows.delete(name);
      return true;
    }
    entry.count += 1;
    return entry.count <= max;
  };
}

const typeOf = (value) =>
  Array.isArray(value)
    ? "array"
    : value === null
      ? "null"
      : Number.isInteger(value)
        ? "integer"
        : typeof value;

/**
 * Checks `value` against the subset of JSON Schema the tool schemas use and fills defaults.
 * Returns a copy; throws ToolError naming the first bad field. An object schema without
 * `properties` is free-form (raw API JSON passed through).
 */
export function validate(schema, value, path = "arguments") {
  if (value === undefined && "default" in schema) value = structuredClone(schema.default);
  const actual = typeOf(value);
  const expected = schema.type;
  if (expected) {
    const ok =
      expected === actual ||
      (expected === "number" && actual === "integer") ||
      (Array.isArray(expected) && expected.includes(actual));
    if (!ok) throw new ToolError(`${path} must be ${expected}, got ${actual}.`);
  }
  if (schema.enum && !schema.enum.includes(value))
    throw new ToolError(`${path} must be one of: ${schema.enum.join(", ")}.`);
  if (actual === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength)
      throw new ToolError(`${path} must be at least ${schema.minLength} characters.`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength)
      throw new ToolError(`${path} must be at most ${schema.maxLength} characters.`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value))
      throw new ToolError(`${path} has an invalid format.`);
  }
  if (actual === "integer" || actual === "number") {
    if (schema.minimum !== undefined && value < schema.minimum)
      throw new ToolError(`${path} must be at least ${schema.minimum}.`);
    if (schema.maximum !== undefined && value > schema.maximum)
      throw new ToolError(`${path} must be at most ${schema.maximum}.`);
  }
  if (actual === "array") {
    if (schema.minItems !== undefined && value.length < schema.minItems)
      throw new ToolError(`${path} needs at least ${schema.minItems} items.`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems)
      throw new ToolError(`${path} takes at most ${schema.maxItems} items.`);
    return schema.items
      ? value.map((item, index) => validate(schema.items, item, `${path}[${index}]`))
      : value;
  }
  if (actual === "object" && schema.properties) {
    for (const key of schema.required ?? [])
      if (value[key] === undefined) throw new ToolError(`${path}.${key} is required.`);
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      const child = schema.properties[key];
      if (!child) {
        if (schema.additionalProperties === false)
          throw new ToolError(`${path}.${key} is not a known field.`);
        out[key] = item;
        continue;
      }
      out[key] = validate(child, item, `${path}.${key}`);
    }
    for (const [key, child] of Object.entries(schema.properties))
      if (out[key] === undefined && "default" in child) out[key] = structuredClone(child.default);
    for (const group of schema.oneRequired ?? []) {
      const present = group.filter((key) => out[key] !== undefined);
      if (present.length !== 1)
        throw new ToolError(`${path} needs exactly one of: ${group.join(", ")}.`);
    }
    return out;
  }
  return value;
}
