# Entries

## The break
The runner measures this rule itself on every closed 1-hour candle and lists each coin that meets all of it under ENTRY CANDIDATES. Its numbers are set in `entryPredicates` in risk.yaml; this text only explains them.
- Long: the close is at or above the high of the 20 candles before, ema20 is above ema50, change24h is 0 or more, and Bitcoin's own change7d is 0 or more.
- Short: the close is at or below the low of the 20 candles before, ema20 is not above ema50, and change24h is 0 or less. Shorts need no Bitcoin filter.
- A wide range, or a close well beyond the level, is no reason to skip. In the replay those breaks did at least as well as the tidy ones.

## What you do with the list
- Open every listed coin as a futures trade, from the top down, until the slots are full. The smaller 24-hour move comes first: the day's biggest movers earned nothing in the replay.
- Copy its side, stopLossPrice and takeProfitPrice. Do not measure anything again and do not add a condition of your own.
- Leave a listed coin out only for a fresh importance 7+ headline against the break, and name that headline in your reason.
- A coin that is not listed misses at least one condition and cannot be opened, however good it looks.

## Your call
Every futures_open says its call in `thesis`, so that a person can read the trade without a chart. It is text only and closes nothing (exits).
- `summary`, one line of at most 140 characters: side and coin, the price, why now, then the stop and the target. Take the three prices from the coin's line under ENTRY CANDIDATES. Like: "Short XYZ at 100: the hour closed under its 20-hour low and the day is down. Stop 106, target 82."
- `invalidation.catalyst`, one line of at most 120 characters that starts with "Wrong if": the stop price and what reaching it would say about the break. Like: "Wrong if XYZ is back at 106: a break that gives that much back was a fakeout."
- Plain words: "its 20-hour low", "the day", "the week". No indicator names and no long dash.
- A prediction-market bet gets the same two lines: the outcome and its price, your number and why, then "Wrong if" with the odds you put in probabilityBelow.

## Prediction markets
Only crypto price markets on coins you have indicators for, priced with the method in research. Buy an outcome only if your number beats its price by 16% of the gap to 100 (price 40 needs 50, 60 needs 67, 80 needs 84), never one priced under 20, and put your number in forecastProbability.
