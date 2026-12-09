---
name: catalyst-calendar
description: Build and maintain a calendar of upcoming catalysts across a watchlist, covering token unlocks, protocol upgrades, ETF and regulatory decisions, earnings dates, prediction-market resolution dates and macro events. Helps prioritize attention and manage risk ahead of events. Triggers on "catalyst calendar", "upcoming events", "what's coming up", "earnings calendar", "event calendar" or "catalyst tracker".
---

> Adapted from anthropics/financial-services (Apache-2.0), modified by Krypton. Data steps rewritten for the tools a Krypton bot has; Excel, Word and PowerPoint output removed.

# Catalyst Calendar

## Research rules (apply to everything below)

- Information only. You are software, not a broker or adviser: give no investment advice, never present a prediction or scenario as certain, and never promise returns.
- Never place, change or cancel an order or trade from this skill. If the user wants to act, they decide and act themselves; you can write down the idea (asset, side, size, price, reason, what would prove it wrong) for them.
- Remind the user once per conversation that they can lose all the money they trade and that they alone decide and are responsible for every trade.
- Data comes from what this bot has: web search and fetch on public sources, show_chart (the TradingView chart for any EXCHANGE:TICKER symbol), files in the workspace, and any market data app the user connected. Name the source and the date for every number; if a number is missing or stale, say so instead of estimating it, and flag the quality of data from web search.


## Workflow

### Step 1: Define the watchlist

- Assets to track (symbols or names), sector or theme
- Include macro events? (central bank meetings, jobs and inflation data, regulatory deadlines)
- Time horizon: next 2 weeks, month or quarter

### Step 2: Gather catalysts

Use web search and fetch on official sources (project blogs and governance forums, exchange announcements, company investor pages, central bank calendars) and public prediction markets for resolution dates and odds.

**Crypto and market events**: token unlocks and emissions changes, network upgrades and forks, exchange listings and delistings, ETF filings and decisions, governance votes, major conferences, options and futures expiries.

**Prediction markets**: the resolution date and the resolution source stated in the market rules.

**Equity events** (if stocks are in scope): earnings date and time, investor days, debt maturities, regulatory decisions, M&A milestones, lockup expirations.

**Macro events**: central bank decisions, jobs, inflation and growth releases, geopolitical events with market impact.

### Step 3: Calendar view

| Date | Event | Asset or sector | Type | Impact (H/M/L) | User's position or watch | Source | Notes |
|---|---|---|---|---|---|---|---|

### Step 4: Weekly preview

**This week's key events**: day, event, why it matters for the watchlist, what to look at.
**Next week**: early heads-up on important events.
**Risk notes**: events that could move watched assets sharply, binary events, and a reminder of the user's own risk limits. Do not tell the user to position ahead of an event; describe the risk and let the user decide.

### Step 5: Output

A markdown calendar file in the workspace (sortable table) and a short weekly preview. Offer a recurring routine for the weekly preview and for alerts.

## Important notes

- Dates shift: verify against the official source close to the date and show when each date was last checked.
- Track assets with a history of surprise announcements.
- Mark every date as confirmed or unconfirmed, with the source.
- Some catalysts recur (monthly data, quarterly unlocks); keep a template.
- Rank by impact: high, moderate, routine.
- Archive past catalysts with the actual outcome to build pattern recognition.
