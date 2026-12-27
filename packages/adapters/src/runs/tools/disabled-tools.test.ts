import { expect, it } from "vitest";
import { disabledRunTools } from "./disabled-tools.js";

it("keeps browser scripts off unless the deployment turns them on", () => {
  expect(disabledRunTools(undefined, undefined).has("browser_run")).toBe(true);
  expect(disabledRunTools(["shell"], "").has("browser_run")).toBe(true);
  expect(disabledRunTools([], "true").has("browser_run")).toBe(false);
  expect(disabledRunTools(["shell"], "true").has("shell")).toBe(true);
});
