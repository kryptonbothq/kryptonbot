import type { ChatLimits } from "@krypton/core";
import { expect, it } from "vitest";
import { limitsRoute } from "./limits-route";

const subscription = { kind: "subscription", credentialId: "c1" } as unknown as ChatLimits;
const provider = { kind: "provider" } as unknown as ChatLimits;

it("opens the serving connection under Providers", () => {
  expect(limitsRoute(subscription, null)).toEqual({ pathname: "/models", params: { focus: "c1" } });
  expect(limitsRoute(provider, "c2")).toEqual({ pathname: "/models", params: { focus: "c2" } });
});

it("opens Providers unfocused when the connection is unknown", () => {
  expect(limitsRoute(provider, null)).toBe("/models");
  expect(limitsRoute(undefined, null)).toBe("/models");
  expect(limitsRoute(undefined, "c2")).toEqual({ pathname: "/models", params: { focus: "c2" } });
});
