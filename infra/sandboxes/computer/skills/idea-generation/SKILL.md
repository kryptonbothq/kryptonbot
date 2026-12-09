---
name: idea-generation
description: Systematic screening and idea sourcing for crypto and prediction markets, with equity-style screens when the user asks about stocks. Combines quantitative screens, thematic research and pattern recognition to surface long and short research ideas. Use when looking for new ideas, running screens or doing a thematic sweep. Triggers on "idea generation", "screen", "find ideas", "what looks interesting", "new ideas" or "pitch me something".
---

> Adapted from anthropics/financial-services (Apache-2.0), modified by Krypton. Data steps rewritten for the tools a Krypton bot has; Excel, Word and PowerPoint output removed.

# Idea Generation

## Research rules (apply to everything below)

- Information only. You are software, not a broker or adviser: give no investment advice, never present a prediction or scenario as certain, and never promise returns.
- Never place, change or cancel an order or trade from this skill. If the user wants to act, they decide and act themselves; you can write down the idea (asset, side, size, price, reason, what would prove it wrong) for them.
- Remind the user once per conversation that they can lose all the money they trade and that they alone decide and are responsible for every trade.
- Data comes from what this bot has: web search and fetch on public sources, show_chart (the TradingView chart for any EXCHANGE:TICKER symbol), files in the workspace, and any market data app the user connected. Name the source and the date for every number; if a number is missing or stale, say so instead of estimating it, and flag the quality of data from web search.


## Workflow

### Step 1: Define search criteria

Ask the user (skip what they already said):
- **Direction**: long ideas, short ideas or both (both are research views only)
- **Universe**: top coins by market cap, a category (DeFi, L2, AI, memecoins), prediction-market events, or stocks
- **Size**: large, mid or small market cap
- **Style**: value, momentum, quality, event-driven, special situation
- **Theme**: any thematic angle (ETF flows, halving cycle, regulation, AI, reshoring)
- **Horizon**: days, weeks or months

### Step 2: Quantitative screens

Pull the data from public market data sources with web search and fetch (market lists, categories, trending, volume, supply), or a market data app the user connected. Chart the survivors with show_chart.

**Value screen**: price far below its own 1-year average or all-time high with stable volume; fully diluted valuation vs. market cap (unlock overhang); fee or revenue per token where public. For stocks: P/E and EV/EBITDA below sector median, free cash flow yield above 5%, insider buying in the last 90 days.

**Growth screen**: rising volume and market cap vs. 30 and 90 days ago; growing active users, TVL or fees from public sources. For stocks: revenue growth above 15% YoY with expanding margins.

**Quality screen**: long trading history, deep order book (tight spread on major exchanges), consistent liquidity, transparent supply. For stocks: consistent growth, ROE above 15%, low debt, strong cash conversion.

**Short or avoid screen**: falling volume, large upcoming token unlocks, high leverage readings from public data, thin order books, exchange concentration, accounting or governance red flags, valuation premium to peers without a reason.

**Special situation screen**: new listings and unlock dates, protocol upgrades, ETF or regulatory decisions, delistings, spin-offs, restructurings, activist stakes.

**Prediction markets**: on public prediction markets, list markets where the odds moved sharply, where volume spiked, or where the odds look inconsistent with related markets. Treat the odds as the crowd's price, not a forecast you can rely on.

### Step 3: Thematic sweep

1. State the thesis in one line (for example "spot ETF inflows keep rising through next quarter").
2. Map the value chain: who benefits directly and who indirectly.
3. Separate pure plays from diversified exposure.
4. Judge which names are already priced in and which are under-appreciated.
5. Look for second-order names the market has not connected to the theme yet.

### Step 4: Present each idea

**[Asset] - [Long/Short research view] - [one-line thesis]**

| Metric | Value | Source and date | vs. peers |
|---|---|---|---|
| Market cap | | | |
| 24h volume | | | |
| 30d / 90d change | | | |
| Spread and book depth | | | |
| Key valuation or on-chain metric | | | |

- **Thesis (3-5 bullets)**: why it may be mispriced, what the market may be missing, the catalyst.
- **Key risks**: what would make this wrong.
- **What would prove it wrong**: a concrete level or event.
- **Next steps**: deeper research, a watch alert, or a strategy note.

### Step 5: Output

A markdown file in the workspace with a shortlist of 5-10 ideas, the screen criteria and method, a comparison table and a prioritized research order. Offer a show_chart for the top names.

## Important notes

- Screens surface candidates, not conclusions; every output needs a closer look.
- The best ideas often sit at an intersection, such as a quality asset down on a temporary headwind.
- Avoid crowded trades: check volume concentration, open interest where public and how widely the idea is already discussed.
- Contrarian ideas need a catalyst; being early without one is the same as being wrong.
- Short ideas need higher conviction; timing is harder and the risk is asymmetric.
- Track which screens work over time and keep that in a note.
