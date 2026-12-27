# Entries

## Regime filter: the week and the day agree
Dials (edit freely): weekly threshold 3%, daily sign, EMA stack on 1-hour candles, Bitcoin filter for longs.
- Long only when change7d is at least +3%, change24h is above 0, ema20AboveEma50 is true, and Bitcoin's own change7d is above 0.
- Short only when change7d is at most -3%, change24h is below 0 and ema20AboveEma50 is false. Shorts need no Bitcoin filter.
- The runner checks the week, the day and the Bitcoin filter itself and rejects an entry that misses one, so do not propose it.
- Anything else is chop for you, however loud the candle. Flagged uptrend, downtrend and breakout setups are candidates; this filter decides.
- When several coins qualify, take the one with the smaller 24-hour move. The day's biggest movers earned nothing in the replay.

## Entry: the pullback, not the spike
Dials: pullback zone 1 x atr14 around ema20.
- Enter in the trend direction when the last hourly close is on the trend side of ema20 and no more than 1 x atr14 away from it.
- Further away is extended: wait for the next pullback. On the wrong side of ema20 the pullback is not over yet.

## Prediction markets
Only crypto price markets on coins you have indicators for, priced with the method in research. Buy an outcome only if your number beats its price by 16% of the gap to 100 (price 40 needs 50, 60 needs 67, 80 needs 84), never one priced under 20, and put your number in forecastProbability.
