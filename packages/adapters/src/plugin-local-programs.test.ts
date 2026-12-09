import { describe, expect, it } from "vitest";
import {
  parsePluginSource,
  previewPluginInstall,
  withoutLocalServers,
} from "./integrations/plugin-connectors.js";
import { localProgramEntries, localProgramRepo } from "./plugin-local-programs.js";

describe("Shopify Dev (local program)", () => {
  const entry = localProgramEntries().find((item) => item.name === "shopify-dev")!;

  it("is listed as a local developer tool with no connector and no logo claim", () => {
    expect(entry).toMatchObject({
      displayName: "Shopify Dev",
      local: true,
      hasConnector: false,
      skillCount: 0,
      category: "code",
      logo: null,
    });
    expect(entry.description).toMatch(/developer tool/i);
    expect(entry.description).toMatch(/not for managing a store/i);
    expect(entry.source).toBe(`${entry.installedSource}@${entry.id.split("@")[1]}`);
  });

  it("runs the dev server with npx and usage reporting off", () => {
    const repo = localProgramRepo(parsePluginSource(entry.installedSource))!;
    const mcp = JSON.parse(repo.files.find((file) => file.path === "mcp.json")!.content);
    expect(mcp.mcpServers["shopify-dev"]).toEqual({
      type: "stdio",
      command: "npx",
      args: ["-y", "@shopify/dev-mcp@latest"],
      env: { OPT_OUT_INSTRUMENTATION: "true", DO_NOT_TRACK: "1" },
    });
    expect(withoutLocalServers(JSON.stringify(mcp)).local).toBe(true);
  });

  it("previews from code without fetching, leaving the program out of the install", async () => {
    const fetcher = async () => {
      throw new Error("must not fetch");
    };
    const preview = await previewPluginInstall({ source: entry.source, fetcher });
    expect(preview.name).toBe("shopify-dev");
    expect(preview.mcpServers).toEqual([]);
    expect(preview.skills).toEqual([]);
    expect(preview.skipped).toMatchObject([{ kind: "mcp_stdio", name: "shopify-dev" }]);
    expect(preview.resolvedSha).toBe(entry.id.split("@")[1]);
  });

  it("serves only its own addresses", () => {
    expect(
      localProgramRepo(parsePluginSource("https://github.com/example/shopify-dev")),
    ).toBeNull();
    expect(
      localProgramRepo({ ...parsePluginSource(entry.installedSource), subdir: "x" }),
    ).toBeNull();
  });
});
