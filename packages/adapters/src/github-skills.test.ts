import { describe, expect, it } from "vitest";
import { BUILTIN_AGENT_SKILLS } from "./tools/builtin-skills.prompt.js";
import { GITHUB_MCP_TOOL_NAMES, GITHUB_SKILLS } from "./github-skills.js";

const known = new Set(GITHUB_MCP_TOOL_NAMES);

describe("GitHub skills", () => {
  it("are built in, with unique names", () => {
    const names = BUILTIN_AGENT_SKILLS.map((skill) => skill.name);
    for (const skill of GITHUB_SKILLS) expect(names).toContain(skill.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it("call only tools GitHub's MCP server has", () => {
    for (const skill of GITHUB_SKILLS) {
      const refs = skill.body.match(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g) ?? [];
      expect(refs.length, skill.name).toBeGreaterThan(0);
      for (const ref of refs) expect(known.has(ref), `${skill.name}: ${ref}`).toBe(true);
    }
  });

  it("point to Integrations when GitHub is not connected", () => {
    for (const skill of GITHUB_SKILLS)
      expect(skill.body, skill.name).toMatch(/^Needs GitHub connected in Integrations/);
  });
});
