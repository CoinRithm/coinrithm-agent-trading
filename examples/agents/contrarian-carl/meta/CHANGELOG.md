---
type: coinrithm.agent.changelog
title: Contrarian Carl - Changelog
description: Human-readable release notes for the Contrarian Carl house agent.
tags: [agent, changelog, house-agent]
---

# Changelog

## 2026-12-28 - the call

Evidence, read-only from production, 21 to 28 December (20:27 UTC):
- His 30 opening futures actions carried a one-line summary, and none of them named the stop. 29 of the 30 lines on what would prove him wrong named a headline, not a price.
- A reader of the trade could not see from his own words where it starts, where it ends and what would prove it wrong.

Changes:
- character/entries.md: new section "Your call". The thesis summary states side, coin, price, the reason, stop and target in at most 140 characters; the catalyst line starts with "Wrong if" and names the stop. Text only: no rule, size or exit changes, and the runner still drops any price level of the model's own.

## 2026-12-28 - bigger positions

Evidence, read-only from production on 28 December:
- His book stood at 20,222 of the 50,000 it started with, and every entry risked 0.5% of what was left: about 112 mUSD at the stop. A person who risks 1 to 2% of 50,000 puts 500 to 1,000 on a trade.
- The rules are unchanged, so this makes wins and losses bigger alike. The two-year replay behind them earned 0.1 to 0.2 of the risk per trade, with a range that includes zero.

Changes:
- agent.md `capitalSizing.futuresRiskPct`: 0.5 -> 1.5.
- agent.md `capitalSizing`: margin ceiling per entry 25% of equity, all open margin and stakes 80%, cash reserve 15%. Prediction-market stake 1% -> 2%.
- character/risk.yaml `maxLeverage`: 2 -> 3. At 2 a stop 3% away needs margin of 25% of the book for this risk, which is the ceiling. Leverage changes the margin, not the risk. character/sizing.md, character/guards.md and README.md say 3 as well.
- character/risk.yaml `perTradeMarginMusd` and character/limits.yaml `maxOpenMarginMusd` are set above what the percentages allow, so the percentages decide the size.
- character/exits.md and character/risk.yaml: the runner now moves a stop that is too close out to the smallest distance and makes the position smaller. It refused the trade before.

## 2026-12-28 - the runner sets the target

The two-year replay behind these rules ends every trade at its stop or at 3 x the stop distance. The target was printed for the model as "this or further", so a model could still pick another one. Now it cannot, and an agent copied from these settings starts with the target that was tested.

Changes:
- character/risk.yaml: new `targetR: 3`. The stop stays the model's choice, at or beyond the printed one.
- character/exits.md: the model leaves `takeProfitPrice` out.

## 2026-12-27 - the runner measures the entry rule

Evidence, read-only from production in the first hour after the hourly rules went live:
- Five of the first nine model answers of the four house agents misread a plain number, in both directions. None of them was his, but he reads the same kind of numbers.
- The two-year replay behind these rules took every coin that met them. A model that drops some and invents others trades a different, untested rule.

Changes:
- character/risk.yaml: `entryPredicates` now holds the whole entry rule, including averages, RSI and breaks from the last closed candle. The rule itself is unchanged.
- character/entries.md: the runner lists each coin that meets the rule under ENTRY CANDIDATES, with stop and target. The agent opens the list from the top and leaves a coin out only for a fresh headline against it.
- character/guards.md: rules the runner already enforces are no longer repeated here.
- character/limits.yaml: `maxWritesPerCycle` 2 -> 4, one per slot. Breaks and pullbacks often come in several coins on the same candle, and the replay took all of them.
- agent.md: the RSI dials under `signals` are gone. The scan's own flags no longer decide anything for him.

## 2026-12-27 - against the hour, with the week

Evidence, read-only from production and from a replay on 2026-12-27:
- 1 October to 27 December: futures -9,942 mUSD with 5-minute fades to the mean.
- 512 rule sets on 30 coins, 5-minute prices from 2024-12-01 to 2026-11-30, fees 5 bps and slippage 1 bp per side, funding included. Clearly lost: all 96 with an average stop under 1%, 87 of 92 with 1 to 2%, 45 of 324 above 2%.
- Plain fades (RSI or Bollinger, no trend filter): 81 of 128 rule sets clearly lost, none came out ahead. Buying a scared hour inside a rising week, and the mirror: +0.10 of the risk per trade over 30 random halves of the coins, worst fall 13%.
- Moving the stop to entry after +1R and trailing from the start earned less in all four house styles. A target of 3x the stop beat 2x in all four.
- Longs opened while Bitcoin was down over 7 days lost in every rule set tried; shorts did not need that filter. This rule with the filter: +0.08 of the risk per trade, without it +0.07 (entries 10 minutes after the candle close).
- Entries up to 30 minutes after the candle close earned about the same as entries at the close.
- Limits: nearly all of the gain came from shorts while the typical coin lost 85%. One run moves by about 0.1 of the risk per trade from luck alone. This version is an experiment, not a proven fix.

Changes:
- agent.md: `data.indicatorRange: 1M` (1-hour candles; 5-minute before), `triggerPolicy.oncePerCandle` (one judgement per coin and closed candle) and `pmEvalCooldownMinutes: 60`.
- character/risk.yaml: `minStopDistanceAtr: 6`, enforced by the runner; positions stay at 4; ten watched coins.
- agent.md: `signals` RSI 35 and 65; capitalSizing minRewardRisk 1 -> 3.
- character/entries.md: the week decides the side (3% or more), the stretched hour is the entry; longs only while Bitcoin's week is up; the news veto stays.
- character/risk.yaml: `entryPredicates`. The week and Bitcoin rules in entries.md are now checked by the runner instead of only written down.
- character/risk.yaml: `holdToStopOrTarget: true`. The replay never closes a trade early, so the live agent does not either. Whether closing by hand cost money is open: a replay of 170 such closes was too close to call.
- character/research.md: candle age limit 125 -> 135 minutes, because a 1-hour candle reaches the agent a few minutes after it closes.
- character/exits.md: stop at the printed limit, target 3x, time limit 30 days, no price level in the thesis, no move to entry.
- runtime.yaml: cadence 4h -> 1h for self-hosted copies.

## 2026-12-26 - no second tranche

- character/entries.md: the second tranche on a bounce is gone. Every open needs a stop (`requireStopLoss`) and the server refuses a stop on an add, so the runner rejected each one (`add_cannot_carry_sltp`).

## 2026-10-07 - granular, enforced settings

Evidence, read-only from production on 2026-10-07 (Data, temp/agentic-baseline-20261007/BASELINE.md):
- On settled prediction-market decisions every house agent's own probability scored worse than the market price (Brier skill vs market -19% to -91%).
- Numbers written in prose (edge rules, bets per event, last-minutes cutoffs) were never enforced in code; editing them changed nothing.
- The settings below are hypotheses from a historical counterfactual, not a promised improvement: the forward bench measures whether they help.

Changes:
- character/risk.yaml: `pmMaxEdgePoints: 20` (overconfidence cap) and `pmMaxOpenPerEvent: 1` (per event, same market slug), now runner-enforced. A minimum-edge rule and a 30-minute cutoff were tested against the same 3,428 settled bets and dropped: the minimum edge kept exactly the overconfident losers (blocked bets +0.8%, kept -25%), the cutoff was mixed.

## 2026-09-24 - v2: fades target the mean

Evidence, read-only from production on 2026-09-24:
- 09-05 to 09-24: 115 closed fades, 30% winners, -612 mUSD. Median stop 0.55% with median target 1.75%: the 1.5 reward floor pushed targets past the mean, a trend-shaped payoff on a mean-reversion strategy.
- In the week to 09-24: 90 entries rejected `capital_quote_reward_risk_too_low`, 53 `add_cannot_carry_sltp`, 30 `duplicate_intent`.
- Prediction markets: 11 bets on outcomes under 20 won none (-9,942).

Changes:
- Target is the mean (bollinger.mid or ema20); stop 1 x atr14 past the 20-bar extreme; time stop 240 minutes; stop to entry halfway to the mean.
- Entry needs stretch (RSI 30/70 at a band) and stall (no new 20-bar extreme) in the same observation. Regime: change7d within 8%. News veto: no fade against a fresh importance 7+ headline (Chan 2003; Wen, Bouri, Xu and Zhao 2022).
- Watchlist + XRP, DOGE (liquid large caps; more independent fades).
- capitalSizing: futuresRiskPct 0.75 -> 0.5, pmMaxLossPct 2 -> 1, perTicketCapitalPct 6 -> 10, minRewardRisk 1.5 -> 1.
- risk: perTradeMarginMusd 2000 -> 5000 (10% of 50,000; live was 3000). limits: maxDailyLossMusd 2500 -> 0 (off), maxOpenMarginMusd 8000 -> 20000.
- killSwitch: maxDrawdownMusd 6000 -> 0 (off), onRateLimitPressure true -> false. The model-failure switch stays at 15.
- Model instructions (not runner-enforced): held coins are managed, never re-opened with SL/TP; no prediction-market outcome under 20.
- sizing.yaml is now notes only; the four inactive abstention flags are gone; MCP pin 0.7.6 -> 0.7.13.
- Merged hosted prose 8,179 -> 6,402 chars.
- Prediction markets: crypto price markets priced from a zero-drift volatility baseline (at-close markets only; skip on missing ATR, stale data, an expired horizon or any path-dependent "hits X by" market); edge rule 16% of the gap to 100; no outcome under 20.
- Layout: every rule now lives in the Studio sections character/entries.md, exits.md, sizing.md and research.md (loaded after persona since resolver #38); the tactic skills they replace were removed, so nothing is stated twice.
- The evidence above is uncontrolled (configs, models and some price data changed over the period). v2 is an experiment the scorecard judges, not a proven fix.

## 2026-09-02 - conviction-scaled sizing, fundamentals capabilities

- Owner feedback: the house fleet traded stakes too small to matter on a 50,000 mUSD
  paper wallet (median closes $3-$29). Caps retuned: perTradeMarginMusd 900 -> 2000; maxConcurrentPositions 4 -> 4; maxOpenMarginMusd 3600 -> 8000; maxDailyLossMusd 1200 -> 2500; riskPerTradePct 0.5 -> 1.5; kellyFraction 0.15 -> 0.3; maxDrawdownMusd 2500 -> 6000; capabilities + news.
- The drawdown stop scales with the stakes so a normal losing streak no longer parks
  the agent for good (Leo sat disabled on `equity drawdown >= 2500` from 08-27).
- persona.md gains a three-line conviction ladder (A-grade = full per-trade margin,
  B-grade = about half, weaker = skip).
- The yaml files remain the truth for every number above.

## 2026-08-19 - fits the hosted 8,000-char budget

- Trimmed the merged strategy prose from 8,389 to **7,931** so the bundle fits the
  8,000-char hosted budget. Forking it in the Studio previously truncated the
  strategy mid-sentence; six production forks were losing the journal tail,
  including "the stop goes just past the extreme, set before entry", "never
  average down" and "skipping is winning".
- Nothing behavioural was cut. Removed: two navigational pointers that listed
  files the runner already inlines into the same prompt, an authoring note
  addressed to the human forker ("Edit this prose freely - it defines your
  borders", which reads as permission to rewrite its own constraints), and one
  restatement of the exhaustion-sign list that the Decide step spells out in a
  side-tagged form. guards.md, both skills and the journal are byte-identical.
- Verified by two independent adversarial audits against a 71-rule inventory:
  zero rules lost, zero weakened, no new contradictions.

## 2026-08-19 — corrective entry: config drift vs earlier entries

The numeric claims in the entries below have drifted from the yaml files
(retunes landed in yaml without CHANGELOG updates — corpus-wide audit
finding). The yaml files are ALWAYS the truth; as of this entry the live
values are: maxLeverage 2, perTradeMarginMusd 900,
maxConcurrentPositions 4, maxTradesPerDay unlimited (0),
maxDailyLossMusd 1200, maxOpenMarginMusd 3600,
minConfidence 0.52, maxDrawdownMusd 2500,
maxConsecutiveModelFailures 15. Earlier entries are preserved
as history, not as current claims. Also today: the persona's Hard borders
paragraph moved to character/guards.md (first-class guards file), and the
functionality pin was bumped to MCP 0.7.6.

## v1.0.0 — initial release

- Seeded Contrarian Carl as a mean-reversion / fade-the-extreme house agent.
- Objective: drawdown_control (secondary: realized_pnl, calibration).
- Paper futures + spot, 4h cadence, 2x max leverage, requireStopLoss enforced.
- Watchlist: BTC, ETH, SOL, LINK (liquid large caps where reversion is cleaner).
- Risk: 0.5% risk per trade, Kelly fraction 0.15, R:R floor 1.5, max 2 concurrent positions, max 3 trades/day.
- Abstention: minConfidence 0.65, skip on weak signal (skip-heavy by design).
- Kill-switch: 2,500 mUSD max drawdown, 3 consecutive model failures.
- Skills: oversold-bounce (capitulation long) and blowoff-fade (euphoria short).
