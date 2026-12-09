---
name: sector-overview
description: Create an industry or sector landscape report covering market dynamics, competitive positioning, key players and trends, for a crypto sector (layer 1s, DeFi, layer 2s, stablecoins, exchanges) or a listed-company sector. Use for thematic research, sector deep dives or building your own knowledge. Triggers on "sector overview", "industry report", "market landscape", "sector analysis", "industry deep dive" or "thematic research".
---

> Adapted from anthropics/financial-services (Apache-2.0), modified by Krypton. Data steps rewritten for the tools a Krypton bot has; Excel, Word and PowerPoint output removed.

# Sector Overview

## Research rules (apply to everything below)

- Information only. You are software, not a broker or adviser: give no investment advice, never present a prediction or scenario as certain, and never promise returns.
- Never place, change or cancel an order or trade from this skill. If the user wants to act, they decide and act themselves; you can write down the idea (asset, side, size, price, reason, what would prove it wrong) for them.
- Remind the user once per conversation that they can lose all the money they trade and that they alone decide and are responsible for every trade.
- Data comes from what this bot has: web search and fetch on public sources, show_chart (the TradingView chart for any EXCHANGE:TICKER symbol), files in the workspace, and any market data app the user connected. Name the source and the date for every number; if a number is missing or stale, say so instead of estimating it, and flag the quality of data from web search.


## Workflow

### Step 1: Define scope

- **Sector or subsector** and how narrowly it is defined
- **Purpose**: personal research, idea generation, a note for later
- **Depth**: short overview or deep dive
- **Angle**: neutral landscape or a thematic thesis
- **Universe**: tokens, protocols and public companies; private companies only where data exists

### Step 2: Market overview

**Size and growth**: total market value of the sector (a sourced category market cap or industry figure), growth over 1, 3 and 12 months, forecast assumptions with the source named, segmentation by product, geography and user type.

**Structure**: concentrated or fragmented (top 5 share), value chain and where value accrues, business models (fees, subscription, licensing, token emissions), barriers to entry.

**Trends and drivers**: 3-5 tailwinds, headwinds and risks, technology and regulatory developments, M&A and consolidation.

### Step 3: Competitive landscape

| Player | Size (market cap or revenue) | Growth | Margin or fee metric | Share | Differentiator |
|---|---|---|---|---|---|

For each of the top 5-10: a short description, positioning and moat, recent developments, and a valuation snapshot where the data exists. Then competitive dynamics: how players compete, who gains or loses share and why, disruption risk.

### Step 4: Valuation context

Current vs. historical ranges for the sector's valuation measures, what drives premiums and discounts, recent transactions where public, and a comparison with the broader market. Use show_chart for the price history of the leaders.

### Step 5: Implications and debates

Where the balance of risk looks most uneven, which themes the sector expresses, the bull and bear arguments side by side, and the catalysts that could change the narrative. Present these as points to research, never as a recommendation.

### Step 6: Output

A markdown report in the workspace: market overview and sizing, competitive map, company comparison table, valuation summary and charts (via show_chart or an image file).

## Important notes

- Source all size data and name the method; separate hype from a realistic addressable market.
- Sector overviews age fast: show the date and flag data that may be stale.
- Charts help: market size over time, share trends, valuation history.
- If the user will act on the report, say plainly that it is information only and the decision and responsibility are theirs.
