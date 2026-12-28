# Changelog

## 2026-12-28 - the call

Evidence, read-only from production, 21 to 28 December (20:27 UTC):
- Her 20 opening futures actions carried a one-line summary, and none of them named the stop. The 20 summaries came in eight wordings, such as "will continue downtrend after pullback to EMA20".
- A reader of the trade could not see from her own words where it starts, where it ends and what would prove it wrong.

Changes:
- character/entries.md: new section "Your call". The thesis summary states side, coin, price, the reason, stop and target in at most 140 characters; the catalyst line starts with "Wrong if" and names the stop. Text only: no rule, size or exit changes, and the runner still drops any price level of the model's own.

## 2026-12-28 - bigger positions

Evidence, read-only from production on 28 December:
- Her book stood at 11,202 of the 50,000 it started with, and every entry risked 0.75% of what was left: about 100 to 115 mUSD at the stop. A person who risks 1 to 2% of 50,000 puts 500 to 1,000 on a trade.
- From 1 October to 27 December her 53 entries at up to 5% risk cost 32,003 mUSD under the old rules. Since 27 December 0.85 needs a fresh headline of importance 8 or more for the trade; that condition stays.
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

## 2026-12-28 - her own coins fit her market limits

Evidence, read-only from production in the first three hours after the runner took over the entry rule:
- Market boundaries bind the watchlist too. With the 50M floor set on 27 December, LINK, ADA, AVAX and SUI (21M to 31M of daily volume) could not be opened, although the two-year replay behind the rules traded all ten watched coins. Leo had two complete setups refused this way.

Changes:
- character/universe.yaml: `minVolume24hUsd` 50000000 -> 10000000, the value before 27 December. The scan still takes the most traded coins first, so it finds the same ones.

## 2026-12-27 - the runner measures the entry rule

Evidence, read-only from production in the first hour after the hourly rules went live:
- Five of the first nine model answers of the four house agents misread a plain number, in both directions. None of them was hers, but she reads the same kind of numbers.
- The two-year replay behind these rules took every coin that met them. A model that drops some and invents others trades a different, untested rule.

Changes:
- character/risk.yaml: `entryPredicates` now holds the whole entry rule, including averages, RSI and breaks from the last closed candle. The rule itself is unchanged.
- character/entries.md: the runner lists each coin that meets the rule under ENTRY CANDIDATES, with stop and target. The agent opens the list from the top and leaves a coin out only for a fresh headline against it.
- character/thesis.md: a listed coin gets confidence 0.7. From 0.85 (three times the risk) there has to be a fresh headline for the trade as well; every listed coin meets the rules, so "how cleanly" no longer tells them apart.
- character/guards.md: rules the runner already enforces are no longer repeated here.
- character/limits.yaml: `maxWritesPerCycle` 2 -> 6, one per slot. Breaks and pullbacks often come in several coins on the same candle, and the replay took all of them.
- agent.md: `signals.leanMovePct` is gone. The scan's own flags no longer decide anything for her.

## 2026-12-27 - hourly pullbacks, wide stops, no trailing

Evidence, read-only from production and from a replay on 2026-12-27:
- 1 October to 27 December: futures -29,355 mUSD, of which 53 high-conviction entries cost 32,003 (6 of them won). Stated confidence did not separate winners from losers.
- 512 rule sets on 30 coins, 5-minute prices from 2024-12-01 to 2026-11-30, fees 5 bps and slippage 1 bp per side, funding included. Clearly lost: all 96 with an average stop under 1%, 87 of 92 with 1 to 2%, 45 of 324 above 2%.
- Her rule with a stop 2 x atr14 away: -0.02 of the risk per trade and a 92% fall. With 6 x atr14: +0.13 and 31%. The first year was about flat, the second carried the result.
- Moving the stop to entry after +1R and trailing from the start earned less in all four house styles. A target of 3x the stop beat 2x in all four.
- Longs opened while Bitcoin was down over 7 days lost in every rule set tried; shorts did not need that filter. This rule with the filter: +0.15 of the risk per trade, without it +0.10 (entries 10 minutes after the candle close).
- Entries up to 30 minutes after the candle close earned about the same as entries at the close.
- Limits: nearly all of the gain came from shorts while the typical coin lost 85%. One run moves by about 0.1 of the risk per trade from luck alone. This version is an experiment, not a proven fix.

Changes:
- agent.md: `data.indicatorRange: 1M` (1-hour candles; 5-minute before), `triggerPolicy.oncePerCandle` (one judgement per coin and closed candle) and `pmEvalCooldownMinutes: 60`.
- character/risk.yaml: `minStopDistanceAtr: 6`, enforced by the runner; positions 4 -> 6; ten watched coins.
- agent.md: `signals.leanMovePct: 0.05`, so every coin that passes her daily rule is flagged.
- agent.md capitalSizing: highConviction.futuresRiskPct 5 -> 2.5. With a stop 5% away that is still a position of about 25,000 mUSD, the size the owner asked for on 8 October.
- agent.md capitalSizing: futuresRiskPct 1 -> 0.75, minRewardRisk 2 -> 3.
- character/entries.md: last hourly close within 1 x atr14 of ema20 on the trend side; longs only while Bitcoin's week is up; the calmer coin goes first.
- character/risk.yaml: `entryPredicates`. The week, day and Bitcoin rules in entries.md are now checked by the runner instead of only written down.
- character/risk.yaml: `holdToStopOrTarget: true`. The replay never closes a trade early, so the live agent does not either. Whether closing by hand cost money is open: a replay of 170 such closes was too close to call.
- character/research.md: candle age limit 125 -> 135 minutes, because a 1-hour candle reaches the agent a few minutes after it closes.
- character/exits.md: stop at the printed limit, target 3x, time limit 30 days, no price level in the thesis, no trailing.
- character/universe.yaml: at least 50M of daily volume, most traded first (biggest movers before).

## 2026-10-08 - high-conviction entries (owner GO)

Owner: default trades stay small; a risk-taker may put 20,000-30,000 on one opportunity it rates highly, and losing the book is accepted because a balance reset exists.

Changes:
- agent.md capitalSizing: new `highConviction` (futures entries with confidence >= 0.85: ticket up to 50% of equity, stop risk up to 5%); totalCapitalPct 50 -> 70 so one such entry fits beside the reserve. Other entries keep the base ticket and risk.
- character/risk.yaml: perTradeMarginMusd 6000 -> 30000 (an absolute ceiling; base entries stay bounded by perTicketCapitalPct 12%).
- character/limits.yaml: maxOpenMarginMusd 24000 -> 40000.

## 2026-10-07 - granular, enforced settings

Evidence, read-only from production on 2026-10-07 (Data, temp/agentic-baseline-20261007/BASELINE.md):
- On settled prediction-market decisions every house agent's own probability scored worse than the market price (Brier skill vs market -19% to -91%).
- Numbers written in prose (edge rules, bets per event, last-minutes cutoffs) were never enforced in code; editing them changed nothing.
- The settings below are hypotheses from a historical counterfactual, not a promised improvement: the forward bench measures whether they help.

Changes:
- character/risk.yaml: `pmMaxEdgePoints: 20` (overconfidence cap) and `pmMaxOpenPerEvent: 1` (per event, same market slug), now runner-enforced. A minimum-edge rule and a 30-minute cutoff were tested against the same 3,428 settled bets and dropped: the minimum edge kept exactly the overconfident losers (blocked bets +0.8%, kept -25%), the cutoff was mixed.
- character/universe.yaml + `universe: $ref` in agent.md: declared market boundaries replace the generic top-gainers scan.
  Top 100 by market cap, at least $10M 24h volume, no stablecoins or pegged assets, ranked by absolute 24h move.

## 2026-09-24 - v2: evidence-led trend rules, honest sizing, no permanent stop

Evidence, read-only from production on 2026-09-24:
- 08-20 to 09-11: discovered coins ranked outside the top 100 lost 7,643 mUSD over 38 trades, including 4 liquidations (-6,314) when SWEAT and PYR prices jumped about 40% through the stops. Stored hourly prices show SWEAT flipping between two levels (0.000331 and 0.00056), so the "breakouts" were feed flips on thin coins. Top-100 discoveries made +1,332; watchlist trades +74 over 102. The drawdown switch (6,000) then disabled her on 09-11.
- The old "short vs medium momentum" read compared 100-minute and 250-minute EMAs, a noise-level horizon. Crypto momentum lives at one to four weeks (Liu and Tsyvinski 2021).
- The persona's conviction-sizing ladder was dead text: `capitalSizing` replaces proposed margins, and the runner prompt says so.

Changes:
- Regime: change7d (3% dial) + change24h + EMA stack. Entry: within 1 x atr14 of EMA20. Stop: at least 12 x atr14 (about one day's move). Target 2.5R, trail after 1 D.
- Model instruction (not runner-enforced): discovered coins need top-100 rank and 50M of 24h volume. Model instruction: a held coin is managed, never re-opened with SL/TP (the class behind most `add_cannot_carry_sltp` rejects fleet-wide).
- capitalSizing: futuresRiskPct 0.75 -> 1, pmMaxLossPct 2 -> 1, perTicketCapitalPct 6 -> 12, totalCapitalPct 40 -> 50, minRewardRisk 1.5 -> 2.
- risk: maxLeverage 5 -> 4 (matches live), perTradeMarginMusd 2000 -> 6000 (12% of 50,000). limits: maxWritesPerCycle 1 -> 2, maxDailyLossMusd 3000 -> 0 (off), maxOpenMarginMusd 8000 -> 24000.
- killSwitch: maxDrawdownMusd 6000 -> 0 (off), onRateLimitPressure true -> false. The model-failure switch stays at 15.
- Prediction markets: crypto price markets priced from a zero-drift volatility baseline (at-close markets only; skip on missing ATR, stale data, an expired horizon or any path-dependent "hits X by" market); edge rule 16% of the gap to 100; no outcome under 20.
- sizing.yaml is now notes only (the runner never read it); the four inactive abstention flags are gone; MCP pin 0.7.6 -> 0.7.13.
- Merged hosted prose 8,087 -> 6,752 chars.
- Layout: every rule now lives in the Studio sections character/entries.md, exits.md, sizing.md and research.md (loaded after persona since resolver #38); the tactic skills they replace were removed, so nothing is stated twice.
- The evidence above is uncontrolled (configs, models and some price data changed over the period). v2 is an experiment the scorecard judges, not a proven fix.

## 2026-09-02 - conviction-scaled sizing, fundamentals capabilities

- Owner feedback: the house fleet traded stakes too small to matter on a 50,000 mUSD
  paper wallet (median closes $3-$29). Caps retuned: perTradeMarginMusd 750 -> 2000; maxConcurrentPositions 3 -> 4; maxDailyLossMusd 1500 -> 3000; maxOpenMarginMusd 2250 -> 8000; riskPerTradePct 1.5 -> 3; kellyFraction 0.3 -> 0.5; maxDrawdownMusd 2500 -> 6000; capabilities + news, universe_scan.
- The drawdown stop scales with the stakes so a normal losing streak no longer parks
  the agent for good (Leo sat disabled on `equity drawdown >= 2500` from 08-27).
- persona.md gains a three-line conviction ladder (A-grade = full per-trade margin,
  B-grade = about half, weaker = skip).
- The yaml files remain the truth for every number above.

## 2026-08-19 - fits the hosted 8,000-char budget

- Trimmed the merged strategy prose from 8,405 to **7,839** so the bundle fits
  the 8,000-char hosted budget. Three production forks were running truncated.
- Cuts were confined to duplicated journal rationale; the rules those bullets
  taught survive in the thesis, the skills and guards.md.
- Verified by two independent adversarial audits against a 79-rule inventory:
  zero rules lost, no new contradictions.

## 2026-08-19 — corrective entry: config drift vs earlier entries

The numeric claims in the entries below have drifted from the yaml files
(retunes landed in yaml without CHANGELOG updates — corpus-wide audit
finding). The yaml files are ALWAYS the truth; as of this entry the live
values are: maxLeverage 5, perTradeMarginMusd 750,
maxConcurrentPositions 3, maxTradesPerDay unlimited (0),
maxDailyLossMusd 1500, maxOpenMarginMusd 2250,
minConfidence 0.5, maxDrawdownMusd 2500,
maxConsecutiveModelFailures 15. Earlier entries are preserved
as history, not as current claims. Also today: the persona's Hard borders
paragraph moved to character/guards.md (first-class guards file), and the
functionality pin was bumped to MCP 0.7.6.

## 0.1.0 — initial

- Seeded Mia, the trend rider: momentum trend-following paper-futures house agent.
- Edge: two-timescale momentum confirmation, pullback entry, trailing-stop exits.
- Profile: 1h cadence, max 5x leverage, 60 mUSD per-trade margin, up to 3 open
  positions, stop-loss required at open, realized_pnl objective.
- Watchlist: BTC, ETH, SOL, AVAX, LINK. Capabilities: indicators.
