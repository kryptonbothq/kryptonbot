---
name: earnings-preview
description: Build a pre-earnings analysis with consensus numbers, a scenario framework and key metrics to watch for a listed company, and the same pre-event setup for a scheduled crypto catalyst. Use before a company reports quarterly earnings or before a major scheduled event. Triggers on "earnings preview", "what to watch for [company] earnings", "pre-earnings", "earnings setup" or "preview Q[X] for [company]".
---

> Adapted from anthropics/financial-services (Apache-2.0), modified by Krypton. Data steps rewritten for the tools a Krypton bot has; Excel, Word and PowerPoint output removed.

# Earnings Preview

## Research rules (apply to everything below)

- Information only. You are software, not a broker or adviser: give no investment advice, never present a prediction or scenario as certain, and never promise returns.
- Never place, change or cancel an order or trade from this skill. If the user wants to act, they decide and act themselves; you can write down the idea (asset, side, size, price, reason, what would prove it wrong) for them.
- Remind the user once per conversation that they can lose all the money they trade and that they alone decide and are responsible for every trade.
- Data comes from what this bot has: web search and fetch on public sources, show_chart (the TradingView chart for any EXCHANGE:TICKER symbol), files in the workspace, and any market data app the user connected. Name the source and the date for every number; if a number is missing or stale, say so instead of estimating it, and flag the quality of data from web search.


This is research for the user's own decisions elsewhere. For crypto, use the same structure on a scheduled event (upgrade, unlock, ETF decision) and treat "consensus" as the market's stated expectation.

## Workflow

### Step 1: Gather context

- Identify the company and quarter, and the earnings date and time (before or after market).
- Find consensus estimates by web search (revenue, EPS, key segment metrics). Record the source and the date of each number, because consensus changes.
- Read the prior quarter's call for guidance and commentary.
- Pull recent price action with show_chart (TradingView) and note the options-implied move if a public source gives it.

### Step 2: Key metrics framework

**Financial**: revenue vs. consensus (total and by segment), EPS vs. consensus, gross, operating and net margins, free cash flow, forward guidance vs. consensus.

**Operational (sector-specific)**:
- Software: ARR, net retention, remaining performance obligations, customer count
- Retail: same-store sales, traffic, basket size
- Industrials: backlog, book-to-bill, price vs. volume
- Financials: net interest margin, credit quality, loan growth, fee income
- Healthcare: scripts, patient volumes, pipeline updates
- Crypto-linked companies: treasury holdings, mining hash rate and cost, trading volumes

### Step 3: Scenario analysis

| Scenario | Revenue | EPS | Key driver | Possible price reaction |
|---|---|---|---|---|
| Bull | | | | |
| Base | | | | |
| Bear | | | | |

For each: what must happen operationally, what management commentary would signal it, and how the stock moved on similar reports before. These are scenarios to think with, not predictions.

### Step 4: Checklist

The 3-5 items that will decide the reaction: a metric vs. consensus and why it matters, a guidance item, a narrative shift (strategy, M&A, restructuring).

### Step 5: Output

A one-page markdown preview: company, quarter and date; consensus table with sources and dates; metrics to watch ranked by importance; scenario table; checklist; recent price performance and the implied move.

## Important notes

- Always state the source and date of estimates.
- Whisper numbers can matter more than published consensus, but label them as unverified.
- Historical earnings reactions help calibrate expectations; search "[company] earnings reaction history".
- Compare the options-implied move with your scenarios.
