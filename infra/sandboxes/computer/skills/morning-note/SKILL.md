---
name: morning-note
description: Draft a concise morning note summarizing overnight developments, notable moves and key events for the user's watchlist. Tight and clear about what matters, never a recommendation. Triggers on "morning note", "morning brief", "what happened overnight", "market brief", "morning call prep" or "daily note".
---

> Adapted from anthropics/financial-services (Apache-2.0), modified by Krypton. Data steps rewritten for the tools a Krypton bot has; Excel, Word and PowerPoint output removed.

# Morning Note

## Research rules (apply to everything below)

- Information only. You are software, not a broker or adviser: give no investment advice, never present a prediction or scenario as certain, and never promise returns.
- Never place, change or cancel an order or trade from this skill. If the user wants to act, they decide and act themselves; you can write down the idea (asset, side, size, price, reason, what would prove it wrong) for them.
- Remind the user once per conversation that they can lose all the money they trade and that they alone decide and are responsible for every trade.
- Data comes from what this bot has: web search and fetch on public sources, show_chart (the TradingView chart for any EXCHANGE:TICKER symbol), files in the workspace, and any market data app the user connected. Name the source and the date for every number; if a number is missing or stale, say so instead of estimating it, and flag the quality of data from web search.


## Workflow

### Step 1: Overnight developments

Scan the user's watchlist and the market with web search and fetch on public market data (movers, volume, trending, prediction-market odds that moved), show_chart for levels on watched symbols, and web search for news.

**Earnings and guidance**: watchlist companies reporting overnight or pre-market, surprises, guidance changes.

**News and events**: listings, exchange or protocol incidents, M&A, regulatory decisions, management changes, macro data or policy.

**Market context**: overnight moves in major assets, futures or pre-market where available, relevant currency and commodity moves, key data releases today.

### Step 2: Format

Keep it readable in two minutes:

---

**[Date, time zone] Morning note**
**[Watchlist]**

**Top item: [the one thing the user needs to know]**
- 2-3 sentences on what happened and why it matters. State what is fact and what is interpretation.

**Overnight developments**
- [Asset A]: one line on the move or news, with the source
- [Asset B]: one line
- [Market or macro]: the broad context

**Key events today**
- [Time]: event, and what the data would mean either way

**Ideas to research** (only if there are any)
- [Long/Short research view] [Asset]: 1-2 sentence thesis and catalyst
- Risk: what would make this wrong

---

An idea here is a research prompt, not a recommendation. If the user wants to act, they decide and act themselves.

### Step 3: Quick take on a report

If a watched company reported:

| Metric | Consensus | Actual | Beat or miss |
|---|---|---|---|

Two or three sentences: better or worse than expected, and does it change the user's thesis? Show the facts and leave the decision to the user.

### Step 4: Output

Markdown for chat or email, one page at most. Include a show_chart for the main mover when it helps.

## Important notes

- Lead with the most important item; do not bury it.
- "Nothing material overnight" is a valid note.
- Separate actionable events (listings, results, M&A, unlocks) from noise.
- Time-stamp the note; prices may change by the open.
- If an earlier note turned out wrong, say so in the next one.
