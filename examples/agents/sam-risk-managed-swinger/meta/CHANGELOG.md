# Changelog

## 2026-12-28 - the call

Evidence, read-only from production, 21 to 28 December (20:27 UTC):
- His 55 opening futures actions carried a one-line summary, and none of them named the stop. 48 of the 55 lines on what would prove him wrong named a headline, not a price.
- A reader of the trade could not see from his own words where it starts, where it ends and what would prove it wrong.

Changes:
- character/entries.md: new section "Your call". The thesis summary states side, coin, price, the reason, stop and target in at most 140 characters; the catalyst line starts with "Wrong if" and names the stop. Text only: no rule, size or exit changes, and the runner still drops any price level of the model's own.

## 2026-12-28 - bigger positions

Evidence, read-only from production on 28 December:
- His book stood at 14,366 of the 50,000 it started with, and every entry risked 0.75% of what was left: about 143 mUSD at the stop. A person who risks 1 to 2% of 50,000 puts 500 to 1,000 on a trade.
- The rules are unchanged, so this makes wins and losses bigger alike. The two-year replay behind them earned 0.1 to 0.2 of the risk per trade, with a range that includes zero.

Changes:
- agent.md `capitalSizing.futuresRiskPct`: 0.75 -> 1.5.
- agent.md `capitalSizing`: margin ceiling per entry 25% of equity, all open margin and stakes 80%, cash reserve 15%. Prediction-market stake 1% -> 2%.
- character/risk.yaml `perTradeMarginMusd` and character/limits.yaml `maxOpenMarginMusd` are set above what the percentages allow, so the percentages decide the size.
- character/exits.md and character/risk.yaml: the runner now moves a stop that is too close out to the smallest distance and makes the position smaller. It refused the trade before.

## 2026-12-28 - the runner sets the target

The two-year replay behind these rules ends every trade at its stop or at 3 x the stop distance. The target was printed for the model as "this or further", so a model could still pick another one. Now it cannot, and an agent copied from these settings starts with the target that was tested.

Changes:
- character/risk.yaml: new `targetR: 3`. The stop stays the model's choice, at or beyond the printed one.
- character/exits.md: the model leaves `takeProfitPrice` out.

## 2026-12-27 - the runner measures the entry rule

Evidence, read-only from production in the first hour after the hourly rules went live:
- Five of the first nine model answers of the four house agents misread a plain number, in both directions. Sam proposed three longs in BNB at RSI 60 to 62 where his rule says 50 or less, and skipped once because "4.57% is above the 20% storm rule".
- The two-year replay behind these rules took every coin that met them. A model that drops some and invents others trades a different, untested rule.

Changes:
- character/risk.yaml: `entryPredicates` now holds the whole entry rule, including averages, RSI and breaks from the last closed candle. The rule itself is unchanged.
- character/entries.md: the runner lists each coin that meets the rule under ENTRY CANDIDATES, with stop and target. The agent opens the list from the top and leaves a coin out only for a fresh headline against it.
- character/entries.md: the storm rule (no entry with a stop more than 20% away) and the two-loss reset are gone. Neither was part of the tested rule, and the wide-stop case is already handled by the position size.
- character/guards.md: rules the runner already enforces are no longer repeated here.
- character/limits.yaml: `maxWritesPerCycle` 2 -> 5, one per slot. Breaks and pullbacks often come in several coins on the same candle, and the replay took all of them.
- agent.md: `signals.pullbackAtr` is gone. The scan's own flags no longer decide anything for him.

## 2026-12-27 - 4-hour swings, wide stops, no trailing

Evidence, read-only from production and from a replay on 2026-12-27:
- 1 October to 27 December: futures -13,213 mUSD on 5-minute candles. In the last 45 days 372 of 472 exits were stops.
- 512 rule sets on 30 coins, 5-minute prices from 2024-12-01 to 2026-11-30, fees 5 bps and slippage 1 bp per side, funding included. Clearly lost: all 96 with an average stop under 1%, 87 of 92 with 1 to 2%, 45 of 324 above 2%.
- His pullback on 4-hour candles with a stop 2 x atr14 away earned nothing. With 4 x atr14: +0.12 of the risk per trade over 30 random halves of the coins, worst fall 16%.
- Moving the stop to entry after +1R and trailing from the start earned less in all four house styles. A target of 3x the stop beat 2x in all four.
- Longs opened while Bitcoin was down over 7 days lost in every rule set tried; shorts did not need that filter. This rule with the filter: +0.12 of the risk per trade, without it +0.12 (entries 10 minutes after the candle close). That is no difference for him, so the filter stays for safety only.
- Entries up to 30 minutes after the candle close earned about the same as entries at the close.
- Limits: nearly all of the gain came from shorts while the typical coin lost 85%. One run moves by about 0.1 of the risk per trade from luck alone. This version is an experiment, not a proven fix.

Changes:
- agent.md: `data.indicatorRange: 3M` (4-hour candles; 5-minute before), `triggerPolicy.oncePerCandle` (one judgement per coin and closed candle) and `pmEvalCooldownMinutes: 60`.
- character/risk.yaml: `minStopDistanceAtr: 4`, enforced by the runner; positions 4 -> 5; ten watched coins.
- agent.md: `signals.pullbackAtr: 1`. Without it a pullback under EMA20 raised no flag, so the model was never asked about his own entry. capitalSizing minRewardRisk 2 -> 3.
- character/entries.md: the week decides the side (3% or more); 4-hour close within 1 x atr14 of ema50; RSI 50; longs only while Bitcoin's week is up; the storm rule now measures the stop distance.
- character/risk.yaml: `entryPredicates`. The week and Bitcoin rules in entries.md are now checked by the runner instead of only written down.
- character/risk.yaml: `holdToStopOrTarget: true`. The replay never closes a trade early, so the live agent does not either. Whether closing by hand cost money is open: a replay of 170 such closes was too close to call.
- character/research.md: candle age limit 485 -> 500 minutes, because a 4-hour candle reaches the agent a few minutes after it closes.
- character/exits.md: stop at the printed limit, target 3x, time limit 30 days, no price level in the thesis, no half close and no trailing.

## 2026-12-26 - held coins are never added to

- character/guards.md: the rule allowed an add to a winner. Every open needs a stop (`requireStopLoss`) and the server refuses a stop on an add, so no add could pass (`add_cannot_carry_sltp`).

## 2026-10-07 - granular, enforced settings

Evidence, read-only from production on 2026-10-07 (Data, temp/agentic-baseline-20261007/BASELINE.md):
- On settled prediction-market decisions every house agent's own probability scored worse than the market price (Brier skill vs market -19% to -91%).
- Numbers written in prose (edge rules, bets per event, last-minutes cutoffs) were never enforced in code; editing them changed nothing.
- The settings below are hypotheses from a historical counterfactual, not a promised improvement: the forward bench measures whether they help.

Changes:
- character/risk.yaml: `pmMaxEdgePoints: 20` (overconfidence cap) and `pmMaxOpenPerEvent: 1` (per event, same market slug), now runner-enforced. A minimum-edge rule and a 30-minute cutoff were tested against the same 3,428 settled bets and dropped: the minimum edge kept exactly the overconfident losers (blocked bets +0.8%, kept -25%), the cutoff was mixed.

## 2026-09-24 - v2: swing-sized stops, scale-out, no permanent stop

Evidence, read-only from production on 2026-09-24:
- 09-05 to 09-24: 209 closed trades, 37% winners, +646 mUSD. Median stop 0.5%, median hold 153 minutes; fees and slippage (1,447) took 69% of gross profit.
- In the week to 09-24: 73 `add_cannot_carry_sltp`, 30 `capital_quote_reward_risk_too_low`, 28 `duplicate_intent`.
- Prediction markets: 15 bets on outcomes under 20 won none (-9,632); bets above 60 won 6 of 7.

Changes:
- Entry: pullback to within 1 x atr14 of EMA50 with change24h beyond 1% and the EMA stack agreeing, RSI in a cool-off band; skip flat and parabolic days.
- Exit: stop at least 6 x atr14 past the swing; target 2R+; half closed at 1.5R with the stop to entry; the rest trailed 1.5R; time stop 2,880 minutes. Storm rule: no entries while atr14 is above 0.6% of price (Moreira and Muir 2017).
- Model instructions (not runner-enforced): held coins are managed, never re-opened with SL/TP; no prediction-market outcome under 20.
- capitalSizing: pmMaxLossPct 2 -> 1, perTicketCapitalPct 6 -> 12, totalCapitalPct 40 -> 50. futuresRiskPct stays 0.75 and minRewardRisk rises 1.5 -> 2.
- risk: perTradeMarginMusd 2500 -> 6000 (live was 3000). limits: maxWritesPerCycle 1 -> 2, maxDailyLossMusd 3000 -> 0 (off), maxOpenMarginMusd 10000 -> 24000.
- killSwitch: maxDrawdownMusd 7500 -> 0 (off), onRateLimitPressure true -> false. The model-failure switch stays at 15.
- sizing.yaml is now notes only; the four inactive abstention flags are gone; MCP pin 0.7.6 -> 0.7.13.
- Merged hosted prose 7,581 -> 6,031 chars.
- Prediction markets: crypto price markets priced from a zero-drift volatility baseline (at-close markets only; skip on missing ATR, stale data, an expired horizon or any path-dependent "hits X by" market); edge rule 16% of the gap to 100; no outcome under 20.
- Layout: every rule now lives in the Studio sections character/entries.md, exits.md, sizing.md and research.md (loaded after persona since resolver #38); the tactic skills they replace were removed, so nothing is stated twice.
- The evidence above is uncontrolled (configs, models and some price data changed over the period). v2 is an experiment the scorecard judges, not a proven fix.

## 2026-09-02 - conviction-scaled sizing, fundamentals capabilities

- Owner feedback: the house fleet traded stakes too small to matter on a 50,000 mUSD
  paper wallet (median closes $3-$29). Caps retuned: perTradeMarginMusd 1500 -> 2500; maxConcurrentPositions 3 -> 4; maxOpenMarginMusd 4500 -> 10000; maxDailyLossMusd 1500 -> 3000; riskPerTradePct 1 -> 2; kellyFraction 0.3 -> 0.4; maxDrawdownMusd 2500 -> 7500; capabilities + news.
- The drawdown stop scales with the stakes so a normal losing streak no longer parks
  the agent for good (Leo sat disabled on `equity drawdown >= 2500` from 08-27).
- persona.md gains a three-line conviction ladder (A-grade = full per-trade margin,
  B-grade = about half, weaker = skip).
- The yaml files remain the truth for every number above.

## 2026-08-19 — corrective entry: config drift vs earlier entries

The numeric claims in the entries below have drifted from the yaml files
(retunes landed in yaml without CHANGELOG updates — corpus-wide audit
finding). The yaml files are ALWAYS the truth; as of this entry the live
values are: maxLeverage 3, perTradeMarginMusd 1500,
maxConcurrentPositions 3, maxTradesPerDay unlimited (0),
maxDailyLossMusd 1500, maxOpenMarginMusd 4500,
minConfidence 0.52, maxDrawdownMusd 2500,
maxConsecutiveModelFailures 15. Earlier entries are preserved
as history, not as current claims. Also today: the persona's Hard borders
paragraph moved to character/guards.md (first-class guards file), and the
functionality pin was bumped to MCP 0.7.6.

## v1 — initial house agent
- Seeded Sam "the risk-managed swinger": balanced multi-cycle swing futures agent on CoinRithm paper trading.
- Objective: risk-adjusted return, with drawdown control and realized PnL secondary.
- Risk profile: 3x max leverage, ~1% risk per trade solved from the stop, 3 concurrent positions max, 2R minimum reward.
- Cadence 1h, watchlist BTC / ETH / SOL / LINK, model anthropic claude-sonnet-4-6.
- Skills: swing-trend (higher-timeframe entries) and risk-first-sizing (solve size from the stop).
- Drawdown-averse kill switch at 2,500 mUSD; stop-loss required on every entry.
