// Added for the Krypton fork, November 2026: Continue with Google / Apple on mobile: which buttons show
// (App Store guideline 4.8 on iOS) and the linked-account calls.
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchMobileJson } from "./api/api";
import { listLinkedAccounts, mobileSocialProviders, unlinkAccount } from "./krypton-social";

vi.mock("./api/api", () => ({
  authHeaders: vi.fn(async () => ({ authorization: "Bearer session" })),
  currentApiBase: vi.fn(() => "https://krypton.example.test"),
  fetchMobileJson: vi.fn(),
}));
vi.mock("./i18n/i18n", () => ({ t: (value: string) => value }));

afterEach(() => vi.clearAllMocks());

describe("mobileSocialProviders", () => {
  const caps = (google: boolean, apple: boolean) => ({
    providers: [
      ...(google ? [{ id: "google", name: "Google" }] : []),
      ...(apple ? [{ id: "apple", name: "Apple" }] : []),
    ],
  });

  it("shows nothing for an older server or providers off", () => {
    expect(mobileSocialProviders({}, "android")).toEqual([]);
    expect(mobileSocialProviders(null, "ios")).toEqual([]);
    expect(mobileSocialProviders(caps(false, false), "ios")).toEqual([]);
  });

  it("never offers Google on iOS without Sign in with Apple (guideline 4.8), Apple first", () => {
    expect(mobileSocialProviders(caps(true, false), "ios")).toEqual([]);
    expect(mobileSocialProviders(caps(true, true), "ios")).toEqual(["apple", "google"]);
    expect(mobileSocialProviders(caps(false, true), "ios")).toEqual(["apple"]);
  });

  it("offers whatever is on elsewhere, Google first", () => {
    expect(mobileSocialProviders(caps(true, false), "android")).toEqual(["google"]);
    expect(mobileSocialProviders(caps(true, true), "android")).toEqual(["google", "apple"]);
  });
});

describe("linked accounts", () => {
  it("lists account rows with the bearer and drops malformed ones", async () => {
    vi.mocked(fetchMobileJson).mockResolvedValue({
      response: Response.json([]),
      body: [{ id: "a1", providerId: "google" }, { id: 7 }, null],
    });
    await expect(listLinkedAccounts()).resolves.toEqual([{ id: "a1", providerId: "google" }]);
    const [url, init] = vi.mocked(fetchMobileJson).mock.calls[0]!;
    expect(url).toBe("https://krypton.example.test/api/auth/list-accounts");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer session");
  });

  it("unlinks by account id and surfaces a refusal", async () => {
    vi.mocked(fetchMobileJson).mockResolvedValueOnce({ response: Response.json({}), body: {} });
    await unlinkAccount("a1");
    expect(JSON.parse(String(vi.mocked(fetchMobileJson).mock.calls[0]![1].body))).toEqual({
      accountId: "a1",
    });
    vi.mocked(fetchMobileJson).mockResolvedValueOnce({
      response: Response.json({}, { status: 400 }),
      body: {
        code: "FAILED_TO_UNLINK_LAST_ACCOUNT",
        message: "You can't unlink your last account",
      },
    });
    await expect(unlinkAccount("a1")).rejects.toThrow();
  });
});
