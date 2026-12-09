---
name: earnings-analysis
description: Write a post-earnings update for a listed company the user follows, in markdown. Fast-turnaround format focused on beat or miss analysis, key metrics, guidance, updated estimates and what changes for the user's thesis. Use when the user asks for an "earnings update", "quarterly update", "earnings analysis", "Q1/Q2/Q3/Q4 results" or a post-earnings report.
---

> Adapted from anthropics/financial-services (Apache-2.0), modified by Krypton. Data steps rewritten for the tools a Krypton bot has; Excel, Word and PowerPoint output removed.

# Earnings Analysis (post-earnings update)

## Research rules (apply to everything below)

- Information only. You are software, not a broker or adviser: give no investment advice, never present a prediction or scenario as certain, and never promise returns.
- Never place, change or cancel an order or trade from this skill. If the user wants to act, they decide and act themselves; you can write down the idea (asset, side, size, price, reason, what would prove it wrong) for them.
- Remind the user once per conversation that they can lose all the money they trade and that they alone decide and are responsible for every trade.
- Data comes from what this bot has: web search and fetch on public sources, show_chart (the TradingView chart for any EXCHANGE:TICKER symbol), files in the workspace, and any market data app the user connected. Name the source and the date for every number; if a number is missing or stale, say so instead of estimating it, and flag the quality of data from web search.


This is research for the user's own decisions elsewhere. The same method works for a crypto-linked company or a protocol's quarterly report.

**Format**: a markdown report of roughly 1,500 to 3,000 words with 1 to 3 summary tables, written for a reader who already knows the company. Focus on what is new: beat or miss, estimate changes, thesis impact. Save it in the workspace as `<Company>_Q<n>_<Year>_Earnings_Update.md` and add charts with show_chart or an image file.

## Critical requirements

1. **Latest data only.** Check today's date, search the web for the company's latest earnings release, confirm the release date is within the last three months, and confirm the transcript date matches. Never use remembered numbers.
2. **Lead with beat or miss.** Quantify the variance ("revenue beat by $120M, or 3%") and explain why results differed from expectations.
3. **Cite every number.** Name the document and date (earnings release, quarterly filing, call transcript, investor presentation, consensus source and date, prior guidance) and give the link. Put a Sources list at the end.
4. **Show old and new estimates** side by side with the reason for each change. If the user has no estimates of their own, say so and use consensus as the baseline.
5. **Connect results to the user's thesis.** If a thesis file exists, update it (see thesis-tracker) rather than inventing a stance.

## Workflow

1. **Collect** (see references/workflow.md): latest release, filing, transcript, presentation, consensus, prior guidance.
2. **Analyze**: beat or miss per metric, segment and geography breakdown, margins, guidance, management tone from the call.
3. **Update estimates**: current year remaining, next year, and the reason for each change.
4. **Chart**: quarterly revenue, EPS and margin trends, segment mix, key operating metrics, beat or miss summary, estimate revisions. Use show_chart (TradingView) for price context.
5. **Write** the report: summary and takeaways, results, metrics and guidance, thesis impact and risks, estimates, sources.
6. **Check quality** (see references/best-practices.md) before delivering.

## Report outline

- **Header**: company, quarter, date, price and date of price, and "information only, not investment advice".
- **Summary**: beat, in line or miss, a small table (reported vs. estimate vs. variance), three to four takeaways.
- **Results analysis**: revenue, profitability, drivers.
- **Metrics and guidance**: business metrics, new vs. prior guidance, credibility of guidance.
- **Thesis impact**: what is strengthened or weakened, updated risks. Describe the facts and scenarios; leave the decision to the user.
- **Estimates and valuation context**: old vs. new, valuation relative to peers and history, with sources.
- **Sources**: every document with date and link.

## Resources

- references/workflow.md: data collection and analysis steps
- references/best-practices.md: tips, common mistakes and the quality checklist
