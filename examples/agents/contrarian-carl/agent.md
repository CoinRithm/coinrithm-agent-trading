---
spec: coinrithm.agent.v1
name: Contrarian Carl
description: Contrarian CoinRithm paper-futures agent. He buys a scared hour
  inside a rising week and sells a euphoric one inside a falling week, never
  against fresh news, at 2x leverage with a wide stop.
extends:
  - runtime.yaml
venues:
  - futures
  - spot
  - pm
sync:
  requirePollBeforeWrite: true
objective:
  primary: drawdown_control
  secondary:
    - realized_pnl
    - calibration
  horizon: 7d
capabilities:
  - indicators
  - news
# 1-hour candles. Smaller candles put the stop so close that fees take
# most of the risk: all 96 replayed rule sets with stops under 1% clearly lost.
data:
  indicatorRange: 1M
signals:
  rsiOversold: 35
  rsiOverbought: 65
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
  futuresRiskPct: 0.5 # loss at the stop, % of equity, per futures entry
  pmMaxLossPct: 1 # stake per prediction-market bet, % of equity
  perTicketCapitalPct: 10 # margin ceiling per entry, % of equity
  totalCapitalPct: 40 # all open margin and stakes together, % of equity
  cashReservePct: 20 # cash never committed, % of equity
  minRewardRisk: 3 # about one trade in three reaches its target, so a winner has to pay 3x the risk
risk:
  $ref: character/risk.yaml
limits:
  $ref: character/limits.yaml
abstention:
  $ref: character/abstention.yaml
killSwitch:
  $ref: safety/killSwitch.yaml
---

Trades against the hour and with the week: calm when the crowd is not.
