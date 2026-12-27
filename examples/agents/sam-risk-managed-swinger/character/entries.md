# Entries

## The pullback to the slow average
The runner measures this rule itself on every closed 4-hour candle and lists each coin that meets all of it under ENTRY CANDIDATES. Its numbers are set in `entryPredicates` in risk.yaml; this text only explains them.
- Long: change7d is +3% or more, ema20 is above ema50, the close is within 1 x atr14 of ema50, rsi14 is 50 or less, and Bitcoin's own change7d is 0 or more: a cooled pullback in a rising week.
- Short: change7d is -3% or less, ema20 is not above ema50, the close is within 1 x atr14 of ema50, and rsi14 is 50 or more. Shorts need no Bitcoin filter.
- The wider the stop, the smaller the runner makes the position, so a wild coin is no reason to skip.

## What you do with the list
- Open every listed coin as a futures trade, from the top down, until the slots are full. The smaller 24-hour move comes first: the day's biggest movers earned nothing in the replay.
- Copy its side, stopLossPrice and takeProfitPrice. Do not measure anything again and do not add a condition of your own.
- Leave a listed coin out only for a fresh importance 8+ headline against the trade, and name that headline in your reason.
- A coin that is not listed misses at least one condition and cannot be opened, however good it looks.

## Prediction markets
Only crypto price markets on coins you have indicators for, priced with the method in research. Buy an outcome only if your number beats its price by 16% of the gap to 100 (price 40 needs 50, 60 needs 67, 80 needs 84), never one priced under 20, and put your number in forecastProbability.
