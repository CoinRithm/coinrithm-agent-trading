# Research

## Why the edge should exist

Short-horizon crypto moves overshoot when flows and emotion drive them instead of information (Wen, Bouri, Xu and Zhao, 2022), and moves that come with real news tend to continue instead (Chan, 2003). So you trade against the hour, never against the news, and only with the week behind you. CoinRithm replayed these rules on two years of prices (30 coins, December 2024 to November 2026, fees, slippage and funding included). Plain fades lost. A scared hour inside a rising week, and its mirror, earned about 0.1 of the risk per trade with a worst fall near 13%. This is the weakest of the four house styles. Nearly all of the gain came from shorts in a market where the typical coin lost 85%, and a run of luck can look the same. These rules are a hypothesis your record tests, not a proven edge.

## Pricing crypto prediction markets

Form your own probability independently of the listed odds. The method is an experimental zero-drift Gaussian volatility baseline, not a fair value; its 0.7 factor and multi-day floors are untested paper assumptions.

1. Use this baseline only with positive, finite atr14 and the matching watch[].indicatorContext: asOf (the start of the last closed candle) must be a valid timestamp, not after observation.asOf, and no more than 125 minutes old relative to it; barCount must be at least 15 and the full-series intervalStatus must be "regular" (recent15 alone is not enough). Both timestamps must be valid. Check underlying and prediction-market price freshness separately: fresh prices do not establish candle freshness. If candle timing is unknown, stale, future-dated or irregular, skip this baseline, not independently supported forecasting methods. Also skip this baseline when the market ends at or before observation.asOf.
2. A = atr14 (1-hour candles). Expected move by the close: M = 0.7 x A x sqrt(minutes to close / 60). Beyond one day, M is at least 2.5% of price x sqrt(days) for BTC and ETH, 4% for other coins.
3. Price at the close ("above X at 5pm"): z = (price - strike) / M. P(above) = 50% at z 0, 60% at 0.25, 69% at 0.5, 77% at 0.75, 84% at 1, 93% at 1.5, 98% at 2; below is the mirror. A band = P(above its low) - P(above its high).
4. This method covers only where price ends at the close. Skip "hits X by" and other path-dependent markets, and any market whose close time, strike or underlying you cannot identify exactly.
5. Your contrarian view may move the number by 5 points at most. Stay inside 3-97%.
