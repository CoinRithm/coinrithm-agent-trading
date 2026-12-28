# Scorecard: Leo, the breakout hunter

Primary objective: **realized PnL**. Breakout books win about one trade in three and pay on the follow-through. The machine-readable targets live in `scorecard.yaml`.

## Metrics and thresholds

- **Realized PnL:** positive over 7 and 30 days, net of failed breaks.
- **Reward to risk on closed trades:** 3.0, which is also the runner floor.
- **Win rate:** 25-40% is normal for breakouts with a 3x target.
- **Failed-break cost:** losses near 2% of equity, 4% on an entry rated 0.85 or more.
- **Follow-through:** at least 40% of breaks reach +1R before the stop.
- **Activity:** 10 to 25 entries a month. None for two weeks means the filters never fire; several a day means he is back to noise.
- **Discovery hygiene:** zero trades on discovered coins ranked outside the top 100.
- **Hygiene:** no re-opens of a held coin, no prediction-market bets under 20.

## Failing patterns

Pulling a stop closer, closing a quiet trade early, trading breaks against the day, or trading thin discovered coins.
