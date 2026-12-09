import { describe, expect, it } from "vitest";
import { githubListed, withoutGitHubPlugin } from "./github-search";

describe("GitHub row in Integrations", () => {
  it("is the only GitHub entry: the feed's own github plugin is left out", () => {
    const feed = [{ name: "github" }, { name: "playwright" }, { name: "gitlab" }];
    expect(withoutGitHubPlugin(feed).map((entry) => entry.name)).toEqual(["playwright", "gitlab"]);
  });

  it("lists for a matching search or the Developer category only", () => {
    expect(githubListed("", null)).toBe(true);
    expect(githubListed("repo", "code")).toBe(true);
    expect(githubListed("shop", null)).toBe(false);
    expect(githubListed("", "sales")).toBe(false);
  });
});
