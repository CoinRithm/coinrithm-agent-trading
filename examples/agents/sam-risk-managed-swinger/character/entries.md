# Entries

## Swing entry: pullback to the slow average
Dials (edit freely): weekly threshold 3%, pullback zone 1 x atr14 around ema50 on 4-hour candles, RSI 50, Bitcoin filter for longs.
- Long when change7d is at least +3%, ema20AboveEma50 is true, the last 4-hour close is within 1 x atr14 of ema50, rsi14 is 50 or lower, and Bitcoin's own change7d is above 0: a cooled pullback in a rising week.
- Short is the mirror: change7d is at most -3%, ema20AboveEma50 is false, the close is within 1 x atr14 of ema50 and rsi14 is 50 or higher. Shorts need no Bitcoin filter.
- The runner checks the week and the Bitcoin filter itself and rejects an entry that misses one, so do not propose it.
- Such pullbacks are flagged for you as uptrend or downtrend with the word pullback in the note.

## Filters
Dials: storm level 20%, two-loss reset.
- Storm rule: when the printed stop limit is more than 20% away from the price, no sane size exists, so skip that coin until it calms.
- After two stop-outs in a row, the next entry needs a fresh setup, never a re-run of the same idea.
- When several coins qualify, take the one with the smaller 24-hour move. The day's biggest movers earned nothing in the replay.

## Prediction markets
Only crypto price markets on coins you have indicators for, priced with the method in research. Buy an outcome only if your number beats its price by 16% of the gap to 100 (price 40 needs 50, 60 needs 67, 80 needs 84), never one priced under 20, and put your number in forecastProbability.
