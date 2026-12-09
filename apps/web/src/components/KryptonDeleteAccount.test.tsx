// Added for the Krypton fork, November 2026: the account deletion modal walks review, emailed code, then DELETE.
// @vitest-environment jsdom
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  DeletionStepError,
  deleteAccount,
  sendDeletionCode,
  verifyDeletionCode,
} from "../lib/auth/account-security";
import { KryptonDeleteAccountSection } from "./KryptonDeleteAccount";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, index) => text + part + (values[index] ?? ""), ""),
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@krypton/ui-web", () => {
  const Pass = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    Button: ({
      variant: _v,
      size: _s,
      ...props
    }: ComponentProps<"button"> & Record<string, unknown>) => <button {...props} />,
    buttonVariants: () => "",
    Dialog: ({ open, children }: { open: boolean; children: ReactNode }) =>
      open ? <div role="dialog">{children}</div> : null,
    DialogContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    DialogHeader: Pass,
    DialogTitle: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
    DialogDescription: ({ children }: { children: ReactNode }) => <p>{children}</p>,
    Input: (props: ComponentProps<"input">) => <input {...props} />,
    Textarea: (props: ComponentProps<"textarea">) => <textarea {...props} />,
    Label: ({ htmlFor, children }: ComponentProps<"label">) => (
      <label htmlFor={htmlFor}>{children}</label>
    ),
    Spinner: () => null,
    InputOTP: ({
      value,
      onChange,
      onComplete,
      maxLength: _m,
      pattern: _p,
      children: _c,
      ...props
    }: {
      value: string;
      onChange: (value: string) => void;
      onComplete: (value: string) => void;
      maxLength: number;
      pattern: string;
    } & Record<string, unknown>) => (
      <input
        data-testid="otp"
        {...props}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          if (event.target.value.length === 6) onComplete(event.target.value);
        }}
      />
    ),
    InputOTPGroup: Pass,
    InputOTPSlot: () => null,
  };
});
vi.mock("../lib/auth/account-security", async (original) => ({
  ...(await original<typeof import("../lib/auth/account-security")>()),
  sendDeletionCode: vi.fn(),
  verifyDeletionCode: vi.fn(),
  deleteAccount: vi.fn(),
}));

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const assign = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(sendDeletionCode).mockResolvedValue({ success: true });
  vi.mocked(verifyDeletionCode).mockResolvedValue("t".repeat(32));
  vi.mocked(deleteAccount).mockResolvedValue({ success: true });
  vi.stubGlobal("location", { ...window.location, assign });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function render() {
  await act(async () =>
    root.render(
      <MemoryRouter>
        <KryptonDeleteAccountSection email="me@example.test" />
      </MemoryRouter>,
    ),
  );
}
const button = (label: string) =>
  Array.from(host.querySelectorAll("button")).find((item) => item.textContent?.includes(label));
async function click(label: string) {
  const target = button(label);
  expect(target, label).toBeDefined();
  await act(async () => target!.click());
}
async function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const otp = () => host.querySelector<HTMLInputElement>("[data-testid=otp]")!;
const word = () => host.querySelector<HTMLInputElement>("#delete-account-word")!;
const finalButton = () =>
  host.querySelector<HTMLButtonElement>("[data-testid=delete-account-final]")!;

async function toConfirmStep() {
  await render();
  await click("Delete account…");
  await click("Continue");
  await type(otp(), "123456");
}

it("shows a visible danger zone that lists what goes", async () => {
  await render();
  await click("Delete account…");
  const text = host.textContent ?? "";
  for (const item of ["bots", "chat", "Files", "Memories", "Computers", "Connected apps"])
    expect(text).toContain(item);
  expect(host.querySelector("[data-testid=delete-account-export]")).not.toBeNull();
  expect(text).toContain("Step 1 of 3");
});

it("emails a code, verifies it, then asks for DELETE", async () => {
  await render();
  await click("Delete account…");
  await click("Continue");
  expect(sendDeletionCode).toHaveBeenCalledTimes(1);
  expect(host.textContent).toContain("me@example.test");
  expect(host.textContent).toContain("Step 2 of 3");
  await type(otp(), "123456");
  expect(verifyDeletionCode).toHaveBeenCalledWith("123456");
  expect(host.textContent).toContain("Step 3 of 3");
  expect(word()).not.toBeNull();
});

it("keeps the code step with a clear message on a wrong code", async () => {
  vi.mocked(verifyDeletionCode).mockRejectedValue(new DeletionStepError("x", "INVALID_OTP"));
  await render();
  await click("Delete account…");
  await click("Continue");
  await type(otp(), "000000");
  expect(host.querySelector("[role=alert]")?.textContent).toContain("That code is not right");
  expect(word()).toBeNull();
  expect(otp().value).toBe("");
});

it("tells the user when they are locked out", async () => {
  vi.mocked(verifyDeletionCode).mockRejectedValue(new DeletionStepError("x", "TOO_MANY_ATTEMPTS"));
  await render();
  await click("Delete account…");
  await click("Continue");
  await type(otp(), "000000");
  expect(host.querySelector("[role=alert]")?.textContent).toContain("15 minutes");
});

it("enables the final button only for exactly DELETE", async () => {
  await toConfirmStep();
  for (const value of ["", "delete", "Delete", "DELETE ", " DELETE", "DELET"]) {
    await type(word(), value);
    expect(finalButton().disabled, JSON.stringify(value)).toBe(true);
  }
  await type(word(), "DELETE");
  expect(finalButton().disabled).toBe(false);
});

it("deletes, shows the final screen and signs out", async () => {
  await toConfirmStep();
  await type(word(), "DELETE");
  await act(async () => finalButton().click());
  expect(deleteAccount).toHaveBeenCalledWith("t".repeat(32), { code: null, text: "" });
  expect(host.textContent).toContain("Your account was deleted");
  await click("Done");
  expect(assign).toHaveBeenCalledWith("/sign-in");
});

it("returns to the code step when deletion fails, since the token is used up", async () => {
  vi.mocked(deleteAccount).mockRejectedValue(new DeletionStepError("x"));
  await toConfirmStep();
  await type(word(), "DELETE");
  await act(async () => finalButton().click());
  expect(host.textContent).toContain("Step 2 of 3");
  expect(host.querySelector("[role=alert]")?.textContent).toContain(
    "Could not delete your account",
  );
});

it("shows a network failure on step 1 without blaming the deletion", async () => {
  vi.mocked(sendDeletionCode).mockRejectedValue(new TypeError("Failed to fetch"));
  await render();
  await click("Delete account…");
  await click("Continue");
  const alert = host.querySelector("[role=alert]")?.textContent ?? "";
  expect(alert).toContain("Check your connection");
  expect(alert).not.toContain("Could not delete your account");
});

it("moves focus to each new step's field", async () => {
  await render();
  await click("Delete account…");
  await click("Continue");
  expect(document.activeElement).toBe(otp());
  await type(otp(), "123456");
  expect(document.activeElement).toBe(word());
});

it("sends the optional leaving reason with the deletion", async () => {
  await render();
  await click("Delete account…");
  await click("It's too complicated");
  expect(button("It's too complicated")?.getAttribute("aria-pressed")).toBe("true");
  const note = host.querySelector<HTMLTextAreaElement>(
    "[data-testid=delete-account-reason] textarea",
  )!;
  expect(note.maxLength).toBe(500);
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(note, "Found what I need elsewhere");
    note.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("Continue");
  await type(otp(), "123456");
  await type(word(), "DELETE");
  await act(async () => finalButton().click());
  expect(deleteAccount).toHaveBeenCalledWith("t".repeat(32), {
    code: "too_complex",
    text: "Found what I need elsewhere",
  });
});
