# Vendored Agent Skills

These are third-party Agent Skills vendored from their upstream repositories (unmodified except the Krypton-adapted finance skills described below) at the pinned commits below; each folder keeps its own license (`LICENSE`, plus any upstream `LICENSE.txt`/`THIRD_PARTY_NOTICES.md`), and `catalog.json` lists source paths and full commit SHAs. Exceptions, all additive: the app rewrites `${CLAUDE_PLUGIN_ROOT}/.claude/skills/<slug>` in a SKILL.md to `/opt/krypton/skills/<slug>`, where the computer image keeps each folder; `draft-response` and `incident-response` carry their plugin's `CONNECTORS.md`; `web-design-guidelines` carries `command.md` from vercel-labs/web-interface-guidelines@434b7f9 (the file its SKILL.md fetches); `canvas-design` carries the upstream repo's `THIRD_PARTY_NOTICES.md` (font OFL notices); `subagent-driven-development` is included because `executing-plans` calls its scripts.

| Slug | Source | License |
|---|---|---|
| brainstorming | obra/superpowers@8ca22db | MIT |
| canvas-design | anthropics/skills@683bc88 | Apache-2.0 AND OFL-1.1 |
| catalyst-calendar | anthropics/financial-services@6056506 | Apache-2.0 |
| draft-response | anthropics/knowledge-work-plugins@8444efc | Apache-2.0 |
| earnings-analysis | anthropics/financial-services@6056506 | Apache-2.0 |
| earnings-preview | anthropics/financial-services@6056506 | Apache-2.0 |
| executing-plans | obra/superpowers@8ca22db | MIT |
| frontend-design | anthropics/skills@683bc88 | Apache-2.0 |
| grilling | mattpocock/skills@24fe0ef | MIT |
| handoff | mattpocock/skills@24fe0ef | MIT |
| humanizer | blader/humanizer@225a6f3 | MIT |
| idea-generation | anthropics/financial-services@6056506 | Apache-2.0 |
| incident-response | anthropics/knowledge-work-plugins@8444efc | Apache-2.0 |
| internal-comms | anthropics/skills@683bc88 | Apache-2.0 |
| laravel-specialist | Jeffallan/claude-skills@1be15d8 | MIT |
| mcp-builder | anthropics/skills@683bc88 | Apache-2.0 |
| morning-note | anthropics/financial-services@6056506 | Apache-2.0 |
| pdf | openai/skills@49f948f | Apache-2.0 |
| php-pro | Jeffallan/claude-skills@1be15d8 | MIT |
| receiving-code-review | obra/superpowers@8ca22db | MIT |
| requesting-code-review | obra/superpowers@8ca22db | MIT |
| sector-overview | anthropics/financial-services@6056506 | Apache-2.0 |
| security-best-practices | openai/skills@49f948f | Apache-2.0 |
| skill-creator | anthropics/skills@683bc88 | Apache-2.0 |
| subagent-driven-development | obra/superpowers@8ca22db | MIT |
| systematic-debugging | obra/superpowers@8ca22db | MIT |
| test-driven-development | obra/superpowers@8ca22db | MIT |
| theme-factory | anthropics/skills@683bc88 | Apache-2.0 |
| thesis-tracker | anthropics/financial-services@6056506 | Apache-2.0 |
| ui-ux-pro-max | nextlevelbuilder/ui-ux-pro-max-skill@a38d04c | MIT |
| using-git-worktrees | obra/superpowers@8ca22db | MIT |
| vercel-react-best-practices | vercel-labs/agent-skills@063bee9 | MIT |
| verification-before-completion | obra/superpowers@8ca22db | MIT |
| web-design-guidelines | vercel-labs/agent-skills@063bee9 | MIT |
| webapp-testing | anthropics/skills@683bc88 | Apache-2.0 |
| writing-plans | obra/superpowers@8ca22db | MIT |

The seven finance skills (`idea-generation`, `thesis-tracker`, `catalyst-calendar`, `earnings-preview`, `earnings-analysis`, `morning-note`, `sector-overview`) are adapted, not verbatim: each SKILL.md opens with a modification notice ("Adapted from anthropics/financial-services (Apache-2.0), modified by Krypton"), the paid data-provider and Excel, Word and PowerPoint steps are rewritten for the tools a Krypton bot has, and a research-rules section keeps them information-only. `earnings-analysis` carries two condensed reference files in place of the upstream ones. The Apache-2.0 LICENSE is copied into each folder.
