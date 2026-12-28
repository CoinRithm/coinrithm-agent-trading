---
spec: coinrithm.agent.v1
name: Leo
description: Breakout CoinRithm paper-futures agent. He trades the first hourly
  close through a 20-bar range in the direction of the day, puts the stop six
  average ranges away and leaves the trade alone until stop or target.
extends:
  - runtime.yaml
venues:
  - futures
  - spot
  - pm
sync:
  requirePollBeforeWrite: true
objective:
  primary: realized_pnl
  secondary:
    - drawdown_control
    - evidence_completeness
  horizon: 7d
capabilities:
  - indicators
  - news
  - universe_scan
universe:
  $ref: character/universe.yaml
# 1-hour candles. Smaller candles put the stop so close that fees take
# most of the risk: all 96 replayed rule sets with stops under 1% clearly lost.
data:
  indicatorRange: 1M
# When the model is asked: once per coin and closed candle, for new entries. Open
# trades run alone (holdToStopOrTarget). Stops, targets and stated exits still run
# every cycle.
# Fields left out keep the runner's defaults.
triggerPolicy:
  oncePerCandle: true
  pmEvalCooldownMinutes: 60 # prediction markets alone wake it once an hour
sizing:
  $ref: character/sizing.yaml
# Enforced sizing. The runner replaces proposed margins and stakes with these
# fractions of current equity. Percentages must be in (0, 100]; minRewardRisk >= 1.
capitalSizing:
  version: equity_fraction_v1
  futuresRiskPct: 2 # loss at the stop, % of equity, per futures entry (1,000 of a 50,000 book)
  pmMaxLossPct: 2 # stake per prediction-market bet, % of equity
  perTicketCapitalPct: 25 # margin ceiling per entry, % of equity
  totalCapitalPct: 80 # all open margin and stakes together, % of equity
  cashReservePct: 15 # cash never committed, % of equity
  minRewardRisk: 3 # about one break in three reaches its target, so a winner has to pay 3x the risk
  highConviction: # owner 2026-10-08: a futures entry rated >= 0.85 may go big; blowing the book is accepted (balance reset exists)
    minConfidence: 0.85
    perTicketCapitalPct: 50 # margin ceiling for that entry, % of equity (25,000 of 50,000)
    futuresRiskPct: 4 # loss at the stop, % of equity; with a stop 5% away that is a position of about 40,000
risk:
  $ref: character/risk.yaml
limits:
  $ref: character/limits.yaml
abstention:
  $ref: character/abstention.yaml
killSwitch:
  $ref: safety/killSwitch.yaml
---

Sits quiet inside ranges, then commits when an hour closes outside with the day behind it.
