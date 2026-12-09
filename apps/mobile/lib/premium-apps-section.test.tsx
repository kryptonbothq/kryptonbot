// @vitest-environment jsdom
// Added for the Krypton fork, November 2026: the display-only Krypton Cloud cards on mobile.
import type { ReactNode } from "react";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { Linking } from "react-native";
import { expect, it, vi } from "vitest";
import { CLOUD_UPGRADE_URL, PremiumAppsSection } from "../components/premium-apps-section";

vi.mock("./api/api", () => ({ currentApiBase: () => "https://self.example/api" }));
vi.mock("./i18n/i18n", () => ({ useI18n: () => ({ t: (text: string) => text }) }));
vi.mock("./native/native", () => ({ native: {}, useThemedStyles: (factory: () => unknown) => factory() }));
vi.mock("../components/integrations/connector-icon", () => ({
  ConnectorIcon: ({ logo, name }: { logo?: string | null; name: string }) => (
    <i data-logo={logo ?? ""}>{name[0]}</i>
  ),
}));
vi.mock("../components/native/native-action-button", () => ({
  NativeActionButton: ({ label }: { label: string }) => <button type="button">{label}</button>,
}));
vi.mock("react-native", () => {
  const View = ({ children, testID }: { children?: ReactNode; testID?: string }) => (
    <div data-testid={testID}>{children}</div>
  );
  return {
    View,
    Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
    Linking: { openURL: vi.fn() },
    Pressable: ({
      children,
      onPress,
      testID,
      style,
    }: {
      children: ReactNode;
      onPress: () => void;
      testID?: string;
      style?: unknown;
    }) => (
      <button type="button" data-testid={testID} onClick={onPress}>
        {typeof style === "function" ? null : null}
        {children}
      </button>
    ),
  };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function render(props: { query?: string; category?: string }) {
  const host = document.createElement("div");
  const root = createRoot(host);
  act(() => {
    root.render(
      createElement(PremiumAppsSection, {
        plugins: [],
        managedApps: [],
        query: props.query ?? "",
        category: props.category ?? "",
        columns: 1,
      }),
    );
  });
  return host;
}

it("lists Krypton Cloud apps as display-only cards with Popular badges", () => {
  const host = render({});
  expect(host.textContent).toContain("Krypton Cloud apps");
  expect(host.querySelector('[data-testid="premium-app-google-ads"]')?.textContent).toContain(
    "Popular",
  );
  expect(host.textContent).toContain("Cloud version");
  expect(host.querySelector("i")?.getAttribute("data-logo")).toContain(
    "https://self.example/catalog-icons/",
  );
});

it("opens Krypton Cloud sign-up on the MCP plan when a card is pressed", () => {
  const host = render({});
  act(() => {
    (host.querySelector('[data-testid="premium-app-google-ads"]') as HTMLElement).click();
  });
  expect(Linking.openURL).toHaveBeenCalledWith("https://krypton.bot/sign-up?plan=mcp");
  expect(CLOUD_UPGRADE_URL).toBe("https://krypton.bot/sign-up?plan=mcp");
});

it("filters by search and renders nothing when no app matches", () => {
  expect(render({ query: "google ads" }).textContent).toContain("Google Ads");
  expect(render({ query: "zzzz-no-such-app" }).textContent).toBe("");
});
