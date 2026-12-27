---
spec: coinrithm.agent.v1
name: Sam
description: Volatility-managed swing CoinRithm paper-futures agent. He trades
  pullbacks to the slow average on 4-hour candles in the direction of the week,
  sets stops from volatility and holds until stop or target.
extends:
  - runtime.yaml
venues:
  - futures
  - spot
  - pm
sync:
  requirePollBeforeWrite: true
objective:
  primary: risk_adjusted
  secondary:
    - drawdown_control
    - realized_pnl
  horizon: 7d
capabilities:
  - indicators
  - news
# 4-hour candles. Smaller candles put the stop so close that fees take
# most of the risk: all 96 replayed rule sets with stops under 1% clearly lost.
data:
  indicatorRange: 3M
signals:
  pullbackAtr: 1 # flag a trend that is back within 1 x atr14 of EMA50, his entry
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
  futuresRiskPct: 0.75 # loss at the stop, % of equity, per futures entry
  pmMaxLossPct: 1 # stake per prediction-market bet, % of equity
  perTicketCapitalPct: 12 # margin ceiling per entry, % of equity
  totalCapitalPct: 50 # all open margin and stakes together, % of equity
  cashReservePct: 20 # cash never committed, % of equity
  minRewardRisk: 3 # about one swing in three reaches its target, so a winner has to pay 3x the risk
risk:
  $ref: character/risk.yaml
limits:
  $ref: character/limits.yaml
abstention:
  $ref: character/abstention.yaml
killSwitch:
  $ref: safety/killSwitch.yaml
---

Swings with the week from volatility-sized stops and lets the trade run to its stop or target.
