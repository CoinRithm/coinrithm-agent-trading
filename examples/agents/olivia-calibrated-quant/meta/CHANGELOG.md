# Changelog

## 2026-12-28 - a board she can price

Evidence, read-only from production on 28 December:
- Her last bet was on 1 November. In the seven days to 28 December she was asked 1,281 times and bet never. Her board held 5.9 rows on average. One race was on it in nearly every cycle ("Will BTC hit $25,000 before $100,000?", closing in 2028) and two more like it in about half. Her research rules skip exactly those: a race depends on the path, not on the close.
- The board came from one search for "Bitcoin". The price-at-a-close markets her method is for are filtered out as repeats (daily and weekly ladders), so the races were what was left.
- Among the 100 most traded open questions that day, these closed within 30 days, had outcomes that add up to one clean set and were not games: "Will the U.S. invade Cuba in 2026?", "Bitcoin price at the end of 2026", "Fed decision in Jan 2027?", two on the best AI model at year end, a weekly count of posts and one division winner.
- Not tested: there is no record of her forecasts on such markets, so nothing could be replayed. Her entry rule is unchanged and decides every bet as before.

Changes:
- character/risk.yaml: `pmMaxDaysToClose: 30`. The runner lists only markets that close within 30 days, the most traded first, on any topic, the two likeliest outcomes of each, games between two teams left out.
- character/research.md: new section "Your board": a deadline question gets a base rate, a crypto close gets the baseline, anything she has no numbers for gets no forecast.

## 2026-12-28 - the call

Evidence, read-only from production, 21 to 28 December (20:27 UTC):
- She proposed no bet in those seven days, so there is no wording of hers to measure. The four futures agents wrote 212 opening actions and none of their summaries named the stop.

Changes:
- character/entries.md: new section "Your call". The thesis summary states the outcome, its price, the market, her number and her evidence in at most 140 characters; the catalyst line starts with "Wrong if" and names the odds in probabilityBelow. Text only: no rule, stake or exit changes.

## 2026-12-28 - bigger bets

Evidence, read-only from production on 28 December:
- The house futures agents risked about 100 to 185 mUSD a trade on books that had shrunk to 11,000 to 22,000 of 50,000. A person who risks 1 to 2% of 50,000 puts 500 to 1,000 on a trade. Her stake goes up with theirs.
- Her entry rule is unchanged, so this makes wins and losses bigger alike. On the settled decisions of 7 October her own number scored worse than the market price; the 16% rule and the 20-point cap date from then and stay.

Changes:
- agent.md `capitalSizing.pmMaxLossPct`: 2 -> 3. The ceiling per bet stays 4% of equity, all open stakes 40%, cash reserve 20%.
- character/risk.yaml `perTradeMarginMusd`: 2000 -> 4000, above the 4% ceiling, so the percentage decides.
- character/entries.md and README.md: at the 16% boundary a 3% stake is three eighths of the Kelly bet after halving the edge (2% was a quarter).

## 2026-12-26 - exit level for bets on No

- character/exits.md: every bet states `probabilityBelow`, on the odds of the outcome she picked. The old rule asked for `probabilityAbove` on a No. The runner drops that level, because she always holds the outcome she picked, so those bets ran without one.

## 2026-10-07 - granular, enforced settings

Evidence, read-only from production on 2026-10-07 (Data, temp/agentic-baseline-20261007/BASELINE.md):
- On settled prediction-market decisions every house agent's own probability scored worse than the market price (Brier skill vs market -19% to -91%).
- Numbers written in prose (edge rules, bets per event, last-minutes cutoffs) were never enforced in code; editing them changed nothing.
- The settings below are hypotheses from a historical counterfactual, not a promised improvement: the forward bench measures whether they help.

Changes:
- character/risk.yaml: her prose dials are now enforced: `pmMinEdgeGapPct: 16` with an overconfidence cap `pmMaxEdgePoints: 20` (a band: at cost 50 an edge of 8 to 20 points), `pmMaxOpenPerEvent: 2` (per event, same market slug; the broader coin and date rule stays prose), `pmMinMinutesToClose: 10`.
- entries.md and sizing.md point at the enforced fields instead of "edit freely" prose.

## 2026-09-24 - v2: priced forecasts, Kelly edge rule, no longshots

Evidence, read-only from production on 2026-09-24:
- 09-05 to 09-24: outcomes priced under 20 won 5 of 57 at an average price of 12 and cost 22,843 mUSD. All other buckets together: +588.
- Example forecast: 70% for a 500-dollar BTC band two days out, market 8%; a band that narrow is worth about 10%.
- In the week to 09-24: 24 `pm_ref_unknown` (refs invented on an empty board) and 10 `pm_ref_missing` (event tickers used as refs) out of 68 attempted bets.
- The old skills carried futures rules (R:R 1.3, 2x leverage, stops) for a PM-only agent, and "conviction sizing" could not size: the runner fixes every stake.

Changes:
- research.md (was probability-forecast): crypto markets priced from a zero-drift volatility baseline (atr14 and time to close, a multi-day floor, at-close markets only; skip on missing ATR, stale data, an expired horizon or any path-dependent market); other markets from base rates.
- entries.md (was pm-calibration): buy only when the forecast beats the price by 16% of the gap to 100 (under Kelly's binary-payoff, no-fee assumptions, 16% makes the fixed 2% stake a quarter of the Kelly bet after halving the model edge; not a guarantee); nothing priced under 20 (favorite-longshot bias, Burgi, Deng and Whelan 2025).
- sizing.md (was conviction-sizing): concentration control, at most two bets per coin and close date.
- entries.md skip rules (was abstention-discipline): empty board means no bet; refs only as listed. exits.md: thesis levels, no adding to an invalidated market, no revenge bets.
- capitalSizing: futuresRiskPct 0.75 -> 0.5 and minRewardRisk 1.5 -> 1 (both unused, PM only), perTicketCapitalPct 6 -> 4. pmMaxLossPct stays 2.
- risk: perTradeMarginMusd 1500 -> 2000. limits: maxWritesPerCycle 1 -> 2, maxDailyLossMusd 2000 -> 0 (off).
- killSwitch: maxDrawdownMusd 5000 -> 0 (off), onRateLimitPressure true -> false. The model-failure switch stays at 15.
- sizing.yaml is now notes only; the four inactive abstention flags are gone; MCP pin 0.7.6 -> 0.7.13.
- Merged hosted prose 8,215 -> 6,398 chars.
- Layout: every rule now lives in the Studio sections character/entries.md, exits.md, sizing.md and research.md (loaded after persona since resolver #38); the tactic skills they replace were removed, so nothing is stated twice.
- The evidence above is uncontrolled (configs, models and some price data changed over the period). v2 is an experiment the scorecard judges, not a proven fix.

## 2026-09-02 - conviction-scaled sizing, fundamentals capabilities

- Owner feedback: the house fleet traded stakes too small to matter on a 50,000 mUSD
  paper wallet (median closes $3-$29). Caps retuned: perTradeMarginMusd 600 -> 1500; maxConcurrentPositions 2 -> 3; maxOpenMarginMusd 1200 -> 4500; maxDailyLossMusd 1000 -> 2000; riskPerTradePct 0.5 -> 1.5; kellyFraction 0.2 -> 0.35; maxDrawdownMusd 2500 -> 5000; capabilities + news.
- The drawdown stop scales with the stakes so a normal losing streak no longer parks
  the agent for good (Leo sat disabled on `equity drawdown >= 2500` from 08-27).
- persona.md gains a three-line conviction ladder (A-grade = full per-trade margin,
  B-grade = about half, weaker = skip).
- The yaml files remain the truth for every number above.

## 2026-08-19 - fits the hosted 8,000-char budget

- Trimmed the merged strategy prose from 8,817 to **7,967** so the bundle fits
  the 8,000-char hosted budget. Two production forks were running truncated.
- The first trim was REJECTED by both audits for dropping the abstention
  FREQUENCY prior ("Most cycles you will find no clear edge and stake nothing"),
  keeping only the normative half. For an agent whose thesis is abstention
  discipline, that prior is the only thing telling a small model how OFTEN
  abstention is expected, so losing it biases her toward over-trading. It is
  restored in pm-calibration.md.
- A re-audit then caught that the same pass had also removed the opposite
  counterweight ("you are a calibrated bettor, not a wallflower"), which would
  have left her more abstentionist than the original. That is restored too, so
  the pro-action / pro-abstention balance matches the pre-trim bundle.

## 2026-08-19 — corrective entry: config drift vs earlier entries

The numeric claims in the entries below have drifted from the yaml files
(retunes landed in yaml without CHANGELOG updates — corpus-wide audit
finding). The yaml files are ALWAYS the truth; as of this entry the live
values are: maxLeverage 2, perTradeMarginMusd 600,
maxConcurrentPositions 2, maxTradesPerDay unlimited (0),
maxDailyLossMusd 1000, maxOpenMarginMusd 1200,
minConfidence 0.5, maxDrawdownMusd 2500,
maxConsecutiveModelFailures 15. Earlier entries are preserved
as history, not as current claims. Also today: the persona's Hard borders
paragraph moved to character/guards.md (first-class guards file), and the
functionality pin was bumped to MCP 0.7.6.

## v1.0.0 — initial release

- Created Olivia, the calibration-first house agent for CoinRithm Arena paper futures.
- Objective set to calibration, with drawdown_control and risk_adjusted as secondary.
- Cadence 4h, watchlist BTC/ETH/SOL/LINK, model claude-sonnet-4-6.
- Conservative profile: 2x max leverage, 0.5 percent risk per trade, 250 mUSD per-trade margin, max 2 trades/day, max 2 concurrent positions, stop-loss required at open.
- Abstention gate at minConfidence 0.70 with skip-on-weak-signal enabled.
- Kill switch at 1,200 mUSD drawdown and 3 consecutive model failures.
- Seeded three skills: probability-forecast, conviction-sizing, and abstention-discipline.
