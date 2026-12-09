> Adapted from anthropics/financial-services (Apache-2.0), modified by Krypton. Condensed and rewritten for a bot that has web search and fetch, show_chart and workspace files.

# Workflow for earnings updates

Information only, not investment advice. Never place an order from this workflow; the user decides and acts themselves.

## Phase 1: Collect the latest data

**Do not rely on remembered numbers. Search for the newest results.**

1. Write down today's date.
2. Web search: `[Company] latest earnings results`, `[Ticker] earnings latest quarter`, or the company's investor relations page sorted by date.
3. Check the release date. If it is older than three months you have the wrong quarter; search again.
4. Check that the transcript date matches the release date.

Gather, with the date and link for each:
- the earnings release
- the quarterly filing (for US companies, the SEC EDGAR filing)
- the earnings call transcript (read the whole call, including the questions)
- the investor presentation or supplement, if any
- consensus estimates (source and date) and the user's own estimates if they have any
- the prior quarter's guidance

If a document cannot be found, say so in the report instead of filling the gap.

Extract a summary table: reported vs. the user's estimate vs. consensus vs. beat or miss for revenue, gross margin, EBITDA, operating profit and EPS (adjusted and GAAP), plus 2-3 business metrics with year-over-year change.

Note from the call: management tone, topics stressed, what analysts pressed on, guidance (raised, lowered, maintained, introduced) and any surprise.

## Phase 2: Analyze

**Beat or miss, per metric**
- If beat: what drove it, one-time or sustainable, did guidance rise, what it means for the thesis.
- If miss: what went wrong, company-specific or industry-wide, is management correcting it, what it means for the thesis.
- Quantify: "revenue of $13.5B beat the $13.1B estimate by $400M (3%), driven by direct-to-consumer growth of 18% against a 12% estimate."

**Segments, geography, product, channel**: what beat, what lagged, the trend against prior quarters and management's outlook for each.

**Margins**: gross and operating margin up or down, why (pricing, mix, costs, leverage), outlook.

**Guidance**: compare new with prior guidance, with the user's estimates and with consensus. Judge credibility (history of sandbagging or missing). If there is no guidance, say so and give an independent read.

**Estimates**: update the current year (remaining quarters), next year and possibly the year after. Show old, new, change and reason. Changes above about 5 percent usually deserve an explicit explanation.

**Valuation context**: where the stock trades against peers and its own history after the update. Present it as context, not as a target to act on.

**Thesis impact**: what the results strengthen or weaken. If strongly better or worse than expected with guidance moving the same way, say that the thesis needs a fresh look; leave the decision to the user.

## Phase 3: Charts

Chart the trends, not the whole company: quarterly revenue, EPS and margins; segment mix; key operating metrics; beat or miss; estimate revisions; price with show_chart (TradingView). Label every chart with its source and date.

## Phase 4: Write

Follow the outline in SKILL.md. Lead with the conclusion, quantify everything and explain the drivers.

## Phase 5: Check and deliver

Run the checklist in best-practices.md, save the markdown file in the workspace, and give the user a short summary with the file path. Remind the user once that this is information only and the decisions are theirs.
