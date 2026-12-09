// @vitest-environment jsdom
// Modified for the Krypton fork, October 2026: codes stay left-to-right in RTL locales.

import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "./input-otp";

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

function Code() {
  const [value, setValue] = useState("");
  return (
    <InputOTP aria-label="Code" maxLength={6} value={value} onChange={setValue}>
      <InputOTPGroup>
        {[0, 1, 2, 3, 4, 5].map((index) => (
          <InputOTPSlot key={index} index={index} />
        ))}
      </InputOTPGroup>
    </InputOTP>
  );
}

const slots = () =>
  [...host.querySelectorAll('[data-slot="input-otp-slot"]')].map((slot) => slot.textContent);

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  document.documentElement.dir = "rtl";
  document.documentElement.lang = "he";
  // jsdom has no layout; input-otp probes for password-manager badges with it.
  document.elementFromPoint = () => null;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<Code />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.documentElement.removeAttribute("dir");
});

it("lays the code out left to right inside an RTL page", () => {
  const input = host.querySelector("input")!;
  const container = host.querySelector("[data-input-otp-container]")!;
  expect(host.querySelector('[data-slot="input-otp-group"]')!.getAttribute("dir")).toBe("ltr");
  expect(input.getAttribute("dir")).toBe("ltr");
  expect(container.className).toContain("[direction:ltr]");
  expect(input.getAttribute("inputmode")).toBe("numeric");
});

it("fills the boxes left to right when typing and pasting a code", async () => {
  const input = host.querySelector("input")!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    input.focus();
    setValue.call(input, "12");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(slots()).toEqual(["1", "2", "", "", "", ""]);

  // input-otp leaves a desktop paste to the browser, which inserts the text and fires `input`.
  await act(async () => {
    setValue.call(input, "654321");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(slots()).toEqual(["6", "5", "4", "3", "2", "1"]);
});
