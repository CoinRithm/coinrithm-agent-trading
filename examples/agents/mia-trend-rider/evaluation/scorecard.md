# Scorecard: how Mia is graded

Primary objective: **realized PnL** over a rolling 7-day window. Trend following is judged on its right tail, not on its hit rate.

## Metrics and thresholds

- **Realized PnL (primary):** positive over 7 and 30 days.
- **Payoff ratio** (average win / average loss): 2.5 or better. Below 2 over 20+ trades means winners are cut early.
- **Win rate:** 25-40% is normal for this style. Never trade payoff for hit rate.
- **Loss per stop-out:** close to 2% of equity, 4% on an entry rated 0.85 or more (the capitalSizing budget). A loss far above that is a gap or a sizing failure and gets investigated.
- **Exposure time:** share of hours with a position open. A trend follower that is never in the market cannot catch a trend; one that is always in is not filtering.
- **Discovery hygiene:** zero trades on discovered coins ranked outside the top 100.
- **Evidence completeness (secondary):** every entry records the regime reads (change7d, change24h, EMA stack), the stop and the target.

## Failing patterns

Trading chop, chasing price more than 1 x atr14 beyond ema20, pulling a stop closer, closing a quiet trade early, re-opening a coin already held, or buying prediction-market longshots.
