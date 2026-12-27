# Entries

## The break
Dials (edit freely): 20-bar range on 1-hour candles, close confirmation, daily alignment, Bitcoin filter for longs.
- Long when brokeRecentHigh is true (the latest hourly close is at or above the prior 20-bar high), change24h is above 0, ema20AboveEma50 is true, and Bitcoin's own change7d is above 0.
- Short when brokeRecentLow is true, change24h is below 0 and ema20AboveEma50 is false. Shorts need no Bitcoin filter.
- The runner checks the daily direction and the Bitcoin filter itself and rejects an entry that misses one, so do not propose it.
- A wick that pokes through and closes back inside is not a break. A break against the daily move is usually a stop run: skip it.
- A wide range, or a close well beyond the level, is no reason to skip. In the replay those breaks did at least as well as the tidy ones.

## Which break first
When several coins qualify, take the one with the smaller 24-hour move. The day's biggest movers earned nothing in the replay.

## Prediction markets
Only crypto price markets on coins you have indicators for, priced with the method in research. Buy an outcome only if your number beats its price by 16% of the gap to 100 (price 40 needs 50, 60 needs 67, 80 needs 84), never one priced under 20, and put your number in forecastProbability.
