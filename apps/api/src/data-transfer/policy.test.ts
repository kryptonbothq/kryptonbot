import { describe, expect, it } from "vitest";
import { retryImportOptions, scopeKey } from "./policy.js";

const space = (id: string) => ({ id, name: id, isOwner: true });

describe("scopeKey", () => {
  it("matches the same selection in any order, whatever the names", () => {
    expect(scopeKey({ kind: "workspaces", workspaces: [space("a"), space("b")] })).toBe(
      scopeKey({
        kind: "workspaces",
        workspaces: [{ ...space("b"), name: "renamed" }, space("a")],
      }),
    );
  });

  it("tells a single-bot export apart from the whole account", () => {
    const account = scopeKey({ kind: "account", workspaces: [space("a")] });
    const bot = scopeKey({ kind: "bots", workspaces: [space("a")], botIds: ["x"] });
    expect(bot).not.toBe(account);
    expect(scopeKey({ kind: "bots", workspaces: [space("a")], botIds: ["y"] })).not.toBe(bot);
  });
});

describe("retryImportOptions", () => {
  it("drops the plan-fitted bot pick so an upgrade lets waiting bots in", () => {
    const options = retryImportOptions(
      {
        destination: { kind: "newWorkspace" },
        selectedBotSids: ["i:1"],
      } as never,
      ["over_plan_limit"],
    );
    expect(options).not.toHaveProperty("selectedBotSids");
    expect(options.retryOnly).toEqual(["over_plan_limit"]);
    expect(options.destination).toEqual({ kind: "newWorkspace" });
  });
});
