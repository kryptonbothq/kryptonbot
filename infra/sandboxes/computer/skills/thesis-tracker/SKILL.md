---
name: thesis-tracker
description: Maintain and update investment theses for positions and watchlist names in a markdown file. Track data points, catalysts and thesis milestones over time. Use when updating a thesis with new information, reviewing why a position was opened, or checking whether a thesis is still intact. Triggers on "update thesis for [asset]", "is my thesis still intact", "thesis check", "add data point to [asset]" or "review my positions".
---

> Adapted from anthropics/financial-services (Apache-2.0), modified by Krypton. Data steps rewritten for the tools a Krypton bot has; Excel, Word and PowerPoint output removed.

# Thesis Tracker

## Research rules (apply to everything below)

- Information only. You are software, not a broker or adviser: give no investment advice, never present a prediction or scenario as certain, and never promise returns.
- Never place, change or cancel an order or trade from this skill. If the user wants to act, they decide and act themselves; you can write down the idea (asset, side, size, price, reason, what would prove it wrong) for them.
- Remind the user once per conversation that they can lose all the money they trade and that they alone decide and are responsible for every trade.
- Data comes from what this bot has: web search and fetch on public sources, show_chart (the TradingView chart for any EXCHANGE:TICKER symbol), files in the workspace, and any market data app the user connected. Name the source and the date for every number; if a number is missing or stale, say so instead of estimating it, and flag the quality of data from web search.


## Workflow

### Step 1: Define or load the thesis

Look for an existing thesis file in the workspace first (for example theses/<symbol>.md). If creating one, capture:
- **Asset**: name, symbol and venue (an exchange, a prediction market, other)
- **View**: long or short (a research view)
- **Thesis statement**: one or two sentences
- **Key pillars**: 3-5 supporting arguments
- **Key risks**: 3-5 risks that would invalidate it
- **Catalysts**: upcoming events that could prove or disprove it
- **Reference level**: what the asset might be worth if the thesis plays out, labelled as a scenario and not a prediction
- **Invalidation trigger**: the level or event that proves the thesis wrong. This is a note for the user's own decision; it is not an automatic exit and the bot never sells on its own.

If updating, ask the user for the new data point or development, or gather it with web search and fetch, show_chart and any market data app the user connected.

### Step 2: Update log

For each new data point:
- **Date** and **source**
- **Data point**: what changed (listing, unlock, ETF flow, protocol change, odds move, earnings, competitor move)
- **Thesis impact**: strengthens, weakens or neutral, and which pillar
- **Options for the user**: no change, add, trim or exit, as choices to weigh. Do not recommend one as advice.
- **Conviction**: high, medium or low, as the user stated it or as the evidence now reads

### Step 3: Scorecard

| Pillar | Original expectation | Current status | Trend |
|---|---|---|---|

### Step 4: Catalyst table

| Date | Event | Expected impact | Notes |
|---|---|---|---|

### Step 5: Output

Update the thesis file and give a concise summary: scorecard, recent updates, current conviction, next catalysts. Add a show_chart of the asset when price context helps.

## Important notes

- A thesis must be falsifiable; if nothing could disprove it, it is not a thesis.
- Track disconfirming evidence as carefully as confirming evidence.
- Review each thesis at least quarterly, even when nothing dramatic happened.
- If the user holds several positions, offer a full review across all theses.
- Keep the file structured so later sessions can read it back.
