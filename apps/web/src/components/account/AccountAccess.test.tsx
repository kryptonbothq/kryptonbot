// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
// @vitest-environment jsdom
import type { AccountSecurity } from "@krypton/contracts";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fetchAccountSecurity, requestAccountDeletionCode } from "../../lib/auth/account-security";
import { authClient } from "../../lib/auth/auth";
import { ssoAutoStartAllowed } from "../../lib/auth/sso-auto-start";
import { runSessionSsoFlow } from "../../lib/auth/sso-flow";
import { readComposerDraft, writeComposerDraft } from "../../lib/composer/composer-draft";
import { createQueryRoot as createRoot } from "../../lib/query/query-root.test-support";
import { AccountAccess, LinkSsoRow } from "./AccountAccess";

vi.mock("@krypton/ui-web", () => ({
  Button: ({ variant: _variant, ...props }: ComponentProps<"button"> & { variant?: string }) => (
    <button {...props} />
  ),
  Input: (props: ComponentProps<"input">) => <input {...props} />,
  Field: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  FieldLabel: ({ htmlFor, children, ...props }: ComponentProps<"label">) => (
    <label htmlFor={htmlFor} {...props}>
      {children}
    </label>
  ),
}));
vi.mock("../../lib/auth/account-security", () => ({
  fetchAccountSecurity: vi.fn(),
  requestAccountDeletionCode: vi.fn(),
}));
vi.mock("../../lib/auth/auth", () => ({
  authClient: { linkSocial: vi.fn(), signIn: { social: vi.fn() }, deleteUser: vi.fn() },
}));
vi.mock("../../lib/auth/sso-flow", () => ({
  runSessionSsoFlow: vi.fn(async (begin) => begin(true, (url: string) => `popup:${url}`)),
}));
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const security: AccountSecurity = {
  hasPassword: false,
  freshOidcAuth: false,
  ssoLinked: true,
  emailDeletion: false,
  sso: { name: "SSO" },
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(fetchAccountSecurity).mockResolvedValue(security);
  vi.mocked(authClient.linkSocial).mockResolvedValue({
    data: { url: "https://identity.example.test/authorize", redirect: true },
    error: null,
  });
  vi.mocked(authClient.signIn.social).mockResolvedValue({
    data: { url: "https://identity.example.test/authorize", redirect: true },
    error: null,
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
async function render() {
  await act(async () =>
    root.render(
      <>
        <LinkSsoRow />
        <AccountAccess />
      </>,
    ),
  );
}
async function click(label: string) {
  const button = Array.from(host.querySelectorAll("button")).find(
    (button) => button.textContent === label,
  );
  expect(button).toBeDefined();
  await act(async () => button!.click());
}
it("uses the shared desktop flow for linking", async () => {
  await render();
  await click("Link SSO");
  const failed = `${window.location.origin}${window.location.pathname}?sso-link=oidc`;
  expect(runSessionSsoFlow).toHaveBeenCalledWith(expect.any(Function), [
    window.location.href,
    failed,
  ]);
  expect(authClient.linkSocial).toHaveBeenCalledWith(
    expect.objectContaining({
      provider: "oidc",
      disableRedirect: true,
      callbackURL: `popup:${window.location.href}`,
      errorCallbackURL: `popup:${failed}`,
    }),
  );
});
it("shows a failed link's redirect error on the SSO row, not under Delete account", async () => {
  window.history.replaceState(null, "", "/?sso-link=1&error=account_not_linked");
  try {
    await render();
    const alerts = host.querySelectorAll('[role="alert"]');
    expect(alerts).toHaveLength(1);
    expect(host.firstElementChild?.contains(alerts[0]!)).toBe(true);
    await click("Delete");
    await click("Sign in again");
    const clean = `${window.location.origin}/`;
    expect(authClient.signIn.social).toHaveBeenCalledWith(
      expect.objectContaining({ errorCallbackURL: `popup:${clean}` }),
    );
  } finally {
    window.history.replaceState(null, "", "/");
  }
});
it("uses the shared desktop flow for account-bound deletion reauthentication", async () => {
  await render();
  await click("Delete");
  await click("Sign in again");
  expect(runSessionSsoFlow).toHaveBeenCalledWith(expect.any(Function), [window.location.href]);
  expect(authClient.signIn.social).toHaveBeenCalledWith(
    expect.objectContaining({
      disableRedirect: true,
      additionalData: { reauthenticate: true },
      callbackURL: `popup:${window.location.href}`,
      errorCallbackURL: `popup:${window.location.href}`,
    }),
  );
});
it("shows the password deletion path for legacy account security", async () => {
  vi.mocked(fetchAccountSecurity).mockResolvedValue({ ...security, hasPassword: true, sso: null });
  await render();
  await click("Delete");
  expect(host.querySelector('input[type="password"]')).not.toBeNull();
  expect(host.textContent).not.toContain("Sign in again");
  expect(host.textContent).not.toContain("Send deletion code");
});

function deleteButton() {
  return Array.from(host.querySelectorAll("button")).filter(
    (button) => button.textContent === "Delete account",
  )[0]!;
}
it("disables passwordless deletion without a proof or nonempty code", async () => {
  await render();
  await click("Delete");
  expect(deleteButton().disabled).toBe(true);
});
it("refreshes an expired proof before submitting and offers reauthentication", async () => {
  vi.mocked(fetchAccountSecurity)
    .mockResolvedValueOnce({ ...security, freshOidcAuth: true })
    .mockResolvedValue(security);
  await render();
  await click("Delete");
  expect(deleteButton().disabled).toBe(false);
  await act(async () => deleteButton().click());
  expect(fetchAccountSecurity).toHaveBeenCalledTimes(2);
  expect(authClient.deleteUser).not.toHaveBeenCalled();
  expect(deleteButton().disabled).toBe(true);
  expect(host.textContent).toContain("Sign in again");
});
it("keeps account SSO actions available for retry", async () => {
  vi.mocked(runSessionSsoFlow).mockReturnValue(new Promise(() => undefined));
  await render();
  await click("Link SSO");
  await click("Link SSO");
  expect(runSessionSsoFlow).toHaveBeenCalledTimes(2);
  await click("Delete");
  await click("Sign in again");
  await click("Sign in again");
  expect(runSessionSsoFlow).toHaveBeenCalledTimes(4);
});

it("clears saved drafts only once the account is deleted", async () => {
  const location = { assign: vi.fn() };
  vi.stubGlobal("location", location);
  try {
    writeComposerDraft("bot:bot-1", "unsent thought");
    vi.mocked(fetchAccountSecurity).mockResolvedValue({ ...security, freshOidcAuth: true });
    vi.mocked(authClient.deleteUser)
      .mockResolvedValueOnce({
        data: null,
        error: { message: "Server error", status: 500, statusText: "Internal Server Error" },
      })
      .mockResolvedValueOnce({ data: { success: true }, error: null });
    await render();
    await click("Delete");
    await act(async () => deleteButton().click());
    expect(readComposerDraft("bot:bot-1")).toBe("unsent thought");
    await act(async () => deleteButton().click());
    expect(location.assign).toHaveBeenCalledWith("/sign-in");
    expect(readComposerDraft("bot:bot-1")).toBe("");
  } finally {
    vi.unstubAllGlobals();
    localStorage.clear();
  }
});

it("hides the password form once the server can email a deletion code", async () => {
  vi.mocked(fetchAccountSecurity).mockResolvedValue({ ...security, emailDeletion: true });
  await render();
  expect(host.textContent).not.toContain("Delete account");
});

it("keeps sign-in from starting SSO by itself once deletion is asked, even if the answer is lost", async () => {
  vi.stubGlobal("location", { assign: vi.fn() });
  try {
    vi.mocked(fetchAccountSecurity).mockResolvedValue({ ...security, freshOidcAuth: true });
    vi.mocked(authClient.deleteUser).mockRejectedValue(new Error("Network"));
    await render();
    await click("Delete");
    await act(async () => deleteButton().click());
    expect(ssoAutoStartAllowed()).toBe(false);
  } finally {
    vi.unstubAllGlobals();
    localStorage.clear();
  }
});

it("links the selected dedicated provider through the authenticated desktop flow", async () => {
  vi.mocked(runSessionSsoFlow).mockImplementation(async (begin) =>
    begin(true, (url) => `popup:${url}`),
  );
  await act(async () => root.render(<LinkSsoRow provider={{ id: "google", name: "Google" }} />));
  await click("Link Google");
  expect(authClient.linkSocial).toHaveBeenCalledWith(
    expect.objectContaining({ provider: "google", disableRedirect: true }),
  );
});

it("shows a provider return error only on the row that started linking", async () => {
  window.history.replaceState(null, "", "/?sso-link=google&error=account_not_linked");
  await act(async () =>
    root.render(
      <>
        <LinkSsoRow />
        <LinkSsoRow provider={{ id: "google", name: "Google" }} />
        <LinkSsoRow provider={{ id: "apple", name: "Apple" }} />
      </>,
    ),
  );
  expect(host.querySelectorAll('[role="alert"]')).toHaveLength(1);
  expect(host.querySelector('[role="alert"]')?.parentElement?.textContent).toContain("Google");
});

it("refreshes authenticated linked-account state after a successful provider link", async () => {
  window.history.replaceState(null, "", "/");
  const onSecurity = vi.fn();
  const linked = { ...security, linkedProviderIds: ["google"] };
  vi.mocked(fetchAccountSecurity).mockResolvedValue(linked);
  await act(async () =>
    root.render(<LinkSsoRow provider={{ id: "google", name: "Google" }} onSecurity={onSecurity} />),
  );
  await click("Link Google");
  expect(onSecurity).toHaveBeenCalledWith(linked);
});

it.each(["google", "apple"])(
  "hides unsupported linked %s confirmation without email delivery",
  async (id) => {
    vi.mocked(fetchAccountSecurity).mockResolvedValue({
      ...security,
      sso: null,
      ssoLinked: false,
      linkedProviderIds: [id],
    });
    await render();
    await click("Delete");
    expect(deleteButton().disabled).toBe(true);
    expect(host.textContent).not.toContain("Continue with Provider");
    expect(authClient.signIn.social).not.toHaveBeenCalled();
    expect(requestAccountDeletionCode).not.toHaveBeenCalled();
  },
);

it("preserves a configured organization label when linking", async () => {
  await act(async () =>
    root.render(<LinkSsoRow provider={{ id: "oidc", name: "Company Login" }} />),
  );
  await click("Link Company Login");
  expect(authClient.linkSocial).toHaveBeenCalledWith(expect.objectContaining({ provider: "oidc" }));
});
