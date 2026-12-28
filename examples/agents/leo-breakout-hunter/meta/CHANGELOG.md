# Changelog

## 2026-12-28 - the call

Evidence, read-only from production, 21 to 28 December (20:27 UTC):
- His 107 opening futures actions carried a one-line summary, and none of them named the stop. 89 of the 107 also said what would prove him wrong, and none of those lines named the stop either.
- A reader of the trade could not see from his own words where it starts, where it ends and what would prove it wrong.

Changes:
- character/entries.md: new section "Your call". The thesis summary states side, coin, price, the reason, stop and target in at most 140 characters; the catalyst line starts with "Wrong if" and names the stop. Text only: no rule, size or exit changes, and the runner still drops any price level of the model's own.

## 2026-12-28 - bigger positions

Evidence, read-only from production on 28 December:
- His book stood at 21,910 of the 50,000 it started with, and every entry risked 0.75% of what was left: about 180 mUSD (two entries rated 0.85 or more: about 600) at the stop. A person who risks 1 to 2% of 50,000 puts 500 to 1,000 on a trade.
- The rules are unchanged, so this makes wins and losses bigger alike. The two-year replay behind them earned 0.1 to 0.2 of the risk per trade, with a range that includes zero.

Changes:
- agent.md `capitalSizing.futuresRiskPct`: 0.75 -> 2. From confidence 0.85: 2.5 -> 4.
- agent.md `capitalSizing`: margin ceiling per entry 25% of equity, all open margin and stakes 80%, cash reserve 15%. Prediction-market stake 1% -> 2%.
- character/thesis.md: from 0.85 the trade is twice as big (it was about three times).
- character/risk.yaml `perTradeMarginMusd` and character/limits.yaml `maxOpenMarginMusd` are set above what the percentages allow, so the percentages decide the size.
- character/exits.md and character/risk.yaml: the runner now moves a stop that is too close out to the smallest distance and makes the position smaller. It refused the trade before.

## 2026-12-28 - the runner sets the target

The two-year replay behind these rules ends every trade at its stop or at 3 x the stop distance. The target was printed for the model as "this or further", so a model could still pick another one. Now it cannot, and an agent copied from these settings starts with the target that was tested.

Changes:
- character/risk.yaml: new `targetR: 3`. The stop stays the model's choice, at or beyond the printed one.
- character/exits.md: the model leaves `takeProfitPrice` out.

## 2026-12-28 - his own coins fit his market limits

Evidence, read-only from production in the first three hours after the runner took over the entry rule:
- At 00:04 UTC four shorts were complete: DOGE, LINK, XRP and ADA. DOGE and XRP were opened. LINK and ADA were refused as `outside_universe`, because their daily volume (27M and 23M) is under the 50M floor set on 27 December. SUI and AVAX are under it as well.
- The floor was meant for coins found by the scan, but market boundaries bind the watchlist too. The two-year replay behind the rules traded all ten watched coins.

Changes:
- character/universe.yaml: `minVolume24hUsd` 50000000 -> 10000000, the value before 27 December. The scan still takes the most traded coins first, so it finds the same ones.

## 2026-12-27 - the runner measures the entry rule

Evidence, read-only from production in the first hour after the hourly rules went live:
- Five of the first nine model answers of the four house agents misread a plain number, in both directions. Leo skipped four complete breaks at 19:58 because he misread his own Bitcoin rule (Bitcoin was up 7% on the week).
- The two-year replay behind these rules took every coin that met them. A model that drops some and invents others trades a different, untested rule.

Changes:
- character/risk.yaml: `entryPredicates` now holds the whole entry rule, including averages, RSI and breaks from the last closed candle. The rule itself is unchanged.
- character/entries.md: the runner lists each coin that meets the rule under ENTRY CANDIDATES, with stop and target. The agent opens the list from the top and leaves a coin out only for a fresh headline against it.
- character/thesis.md: a listed coin gets confidence 0.7. From 0.85 (three times the risk) there has to be a fresh headline for the break as well; every listed coin meets the rules, so "how cleanly" no longer tells them apart.
- character/guards.md: rules the runner already enforces are no longer repeated here.
- character/limits.yaml: `maxWritesPerCycle` 2 -> 6, one per slot. Breaks and pullbacks often come in several coins on the same candle, and the replay took all of them.

## 2026-12-27 - hourly breaks, wide stops, no trailing

Evidence, read-only from production and from a replay on 2026-12-27:
- 1 October to 27 December: 1,799 futures trades, -20,917 mUSD. In the last 45 days 802 stops cost 35,756 mUSD and 162 targets paid 35,582.
- 512 rule sets on 30 coins, 5-minute prices from 2024-12-01 to 2026-11-30, fees 5 bps and slippage 1 bp per side, funding included. Clearly lost: all 96 with an average stop under 1%, 87 of 92 with 1 to 2%, 45 of 324 above 2%.
- Hourly breaks with a stop 2 x atr14 away: +0.03 of the risk per trade and a 77% fall on the way. With 6 x atr14: +0.12 and 26%. The old filter against wide ranges was the wrong way round: breaks out of ranges wider than 8 x atr14 did best.
- Moving the stop to entry after +1R and trailing from the start earned less in all four house styles. A target of 3x the stop beat 2x in all four.
- Longs opened while Bitcoin was down over 7 days lost in every rule set tried; shorts did not need that filter. This rule with the filter: +0.23 of the risk per trade, without it +0.18 (entries 10 minutes after the candle close).
- Entries up to 30 minutes after the candle close earned about the same as entries at the close.
- Limits: nearly all of the gain came from shorts while the typical coin lost 85%. One run moves by about 0.1 of the risk per trade from luck alone. This version is an experiment, not a proven fix.

Changes:
- agent.md: `data.indicatorRange: 1M` (1-hour candles; 5-minute before), `triggerPolicy.oncePerCandle` (one judgement per coin and closed candle) and `pmEvalCooldownMinutes: 60`.
- character/risk.yaml: `minStopDistanceAtr: 6`, enforced by the runner; positions 3 -> 6; ten watched coins.
- agent.md capitalSizing: highConviction.futuresRiskPct 5 -> 2.5. With a stop 5% away that is still a position of about 25,000 mUSD, the size the owner asked for on 8 October.
- agent.md capitalSizing: minRewardRisk 2 -> 3.
- character/entries.md: hourly close through the 20-bar range with the day behind it; longs only while Bitcoin's week is up; the coil filter and the chase limit are gone; the calmer coin goes first.
- character/risk.yaml: `entryPredicates`. The day and Bitcoin rules in entries.md are now checked by the runner instead of only written down.
- character/risk.yaml: `holdToStopOrTarget: true`. The replay never closes a trade early, so the live agent does not either. Whether closing by hand cost money is open: a replay of 170 such closes was too close to call.
- character/research.md: candle age limit 125 -> 135 minutes, because a 1-hour candle reaches the agent a few minutes after it closes.
- character/exits.md: stop at the printed limit, target 3x, time limit 30 days, no price level in the thesis, no trailing.
- character/universe.yaml: at least 50M of daily volume, most traded first (biggest movers before).

## 2026-10-08 - high-conviction entries (owner GO)

Owner: default trades stay small; a risk-taker may put 20,000-30,000 on one opportunity it rates highly, and losing the book is accepted because a balance reset exists.

Changes:
- agent.md capitalSizing: new `highConviction` (futures entries with confidence >= 0.85: ticket up to 50% of equity, stop risk up to 5%); totalCapitalPct 40 -> 70 so one such entry fits beside the reserve. Other entries keep the base ticket and risk.
- character/risk.yaml: perTradeMarginMusd 5000 -> 30000 (an absolute ceiling; base entries stay bounded by perTicketCapitalPct 10%).
- character/limits.yaml: maxOpenMarginMusd 15000 -> 35000.

## 2026-10-07 - granular, enforced settings

Evidence, read-only from production on 2026-10-07 (Data, temp/agentic-baseline-20261007/BASELINE.md):
- On settled prediction-market decisions every house agent's own probability scored worse than the market price (Brier skill vs market -19% to -91%).
- Numbers written in prose (edge rules, bets per event, last-minutes cutoffs) were never enforced in code; editing them changed nothing.
- The settings below are hypotheses from a historical counterfactual, not a promised improvement: the forward bench measures whether they help.

Changes:
- character/risk.yaml: `pmMaxEdgePoints: 20` (overconfidence cap) and `pmMaxOpenPerEvent: 1` (per event, same market slug), now runner-enforced. A minimum-edge rule and a 30-minute cutoff were tested against the same 3,428 settled bets and dropped: the minimum edge kept exactly the overconfident losers (blocked bets +0.8%, kept -25%), the cutoff was mixed.
- character/universe.yaml + `universe: $ref` in agent.md: declared market boundaries replace the generic top-gainers scan.
  Top 100 by market cap, at least $10M 24h volume, no stablecoins or pegged assets, ranked by absolute 24h move.

## 2026-09-24 - v2: observable breakout rules, discovery floor, no permanent stop

Evidence, read-only from production on 2026-09-24:
- 08-20 to 09-09: 22 trades on discovered coins, all ranked outside the top 100, lost 5,195 mUSD (T, DEGO, AVT, XCN; a 3,000 SWEAT liquidation on a feed flip). They drove the `equity drawdown >= 7500` disable on 09-04. Watchlist trades: -383 over 132.
- Prediction markets: +5,131 over 18 bets at an average price of 37.
- The old rules required "volume on the break above the recent average" and a "retest of the broken level". Neither is observable: the runner exposes only rolling 24h volume and a 20-bar window, so the model had to guess.

Changes:
- Break rule: brokeRecentHigh/Low (a close through the prior 20 bars) with change24h and the EMA stack agreeing; skip if more than 2 x atr14 past the level.
- Quality filter (replaces the retest skill's content): range20 under 5 x atr14 is a coil, over 8 x atr14 is chaos. Evidence: volatility mean reversion (Engle and Patton 2001), range breaks (Brock, Lakonishok and LeBaron 1992).
- Stop 1 x atr14 back inside the level; target 2R+ (prior range height); time stop 1,440 minutes.
- Model instruction (not runner-enforced): discovered coins need top-100 rank and 50M of 24h volume; held coins are managed, never re-opened with SL/TP; no prediction-market outcome under 20.
- capitalSizing: pmMaxLossPct 2 -> 1, perTicketCapitalPct 6 -> 10, minRewardRisk 1.5 -> 2.
- risk: maxLeverage 5 -> 4 (matches live), perTradeMarginMusd 3000 -> 5000. limits: maxWritesPerCycle 1 -> 2, maxDailyLossMusd 3000 -> 0 (off), maxOpenMarginMusd 9000 -> 15000.
- killSwitch: maxDrawdownMusd 7500 -> 0 (off), onRateLimitPressure true -> false. The model-failure switch stays at 15.
- scorecard.yaml: drawdown graded instead of enforced; activity 1-6 entries on an active day; follow-through and discovery-rank metrics.
- sizing.yaml is now notes only; the four inactive abstention flags are gone; MCP pin 0.7.6 -> 0.7.13.
- Merged hosted prose 7,648 -> 6,409 chars.
- Prediction markets: crypto price markets priced from a zero-drift volatility baseline (at-close markets only; skip on missing ATR, stale data, an expired horizon or any path-dependent "hits X by" market); edge rule 16% of the gap to 100; no outcome under 20.
- Layout: every rule now lives in the Studio sections character/entries.md, exits.md, sizing.md and research.md (loaded after persona since resolver #38); the tactic skills they replace were removed, so nothing is stated twice.
- The evidence above is uncontrolled (configs, models and some price data changed over the period). v2 is an experiment the scorecard judges, not a proven fix.

## 2026-09-02 - conviction-scaled sizing, fundamentals capabilities

- Owner feedback: the house fleet traded stakes too small to matter on a 50,000 mUSD
  paper wallet (median closes $3-$29). Caps retuned: perTradeMarginMusd 1500 -> 3000; maxConcurrentPositions 2 -> 3; maxOpenMarginMusd 3000 -> 9000; maxDailyLossMusd 1500 -> 3000; riskPerTradePct 2 -> 3; kellyFraction 0.3 -> 0.5; maxDrawdownMusd 2500 -> 7500; capabilities + news, universe_scan.
- The drawdown stop scales with the stakes so a normal losing streak no longer parks
  the agent for good (Leo sat disabled on `equity drawdown >= 2500` from 08-27).
- persona.md gains a three-line conviction ladder (A-grade = full per-trade margin,
  B-grade = about half, weaker = skip).
- The yaml files remain the truth for every number above.

## 2026-08-19 — corrective entry: config drift vs earlier entries

The numeric claims in the entries below have drifted from the yaml files
(retunes landed in yaml without CHANGELOG updates — corpus-wide audit
finding). The yaml files are ALWAYS the truth; as of this entry the live
values are: maxLeverage 5, perTradeMarginMusd 1500,
maxConcurrentPositions 2, maxTradesPerDay unlimited (0),
maxDailyLossMusd 1500, maxOpenMarginMusd 3000,
minConfidence 0.52, maxDrawdownMusd 2500,
maxConsecutiveModelFailures 15. Earlier entries are preserved
as history, not as current claims. Also today: the persona's Hard borders
paragraph moved to character/guards.md (first-class guards file), and the
functionality pin was bumped to MCP 0.7.6.

## v1 — initial

- Seeded Leo "the breakout hunter": volatility-breakout paper-futures agent on a 1h cadence.
- Edge: range break confirmed by candle close beyond a tested level plus volume expansion; skip everything mid-range or thin.
- Risk profile: 5x max leverage, 2 concurrent positions, fewer/larger sizing, 2.5 min reward-to-risk, stop-loss required at entry.
- Objective realized_pnl with drawdown_control and evidence_completeness as secondary.
- Skills: breakout (range break with confirmation) and volatility-expansion (compression-then-expansion timing, tightens leverage to 4x on the retest play).
- Watchlist: BTC, ETH, SOL, AVAX, LINK. Paper only, 50,000 mUSD, not financial advice.
