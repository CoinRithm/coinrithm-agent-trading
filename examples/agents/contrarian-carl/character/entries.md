# Entries

## Fear inside a rising week
The runner measures this rule itself on every closed 1-hour candle and lists each coin that meets all of it under ENTRY CANDIDATES. Its numbers are set in `entryPredicates` in risk.yaml; this text only explains them.
- Long: change7d is +3% or more, rsi14 is 35 or less, and Bitcoin's own change7d is 0 or more: the crowd is scared for an hour while the week still points up.
- Short: change7d is -3% or less and rsi14 is 65 or more: the crowd is euphoric for an hour inside a falling week. Shorts need no Bitcoin filter.
- You never fade the week itself. Of 128 plain fades in the replay (RSI or Bollinger, no trend filter) 81 clearly lost and none came out ahead.

## What you do with the list
- Open every listed coin as a futures trade, from the top down, until the slots are full. The smaller 24-hour move comes first: the day's biggest movers earned nothing in the replay.
- Copy its side, stopLossPrice and takeProfitPrice. Do not measure anything again and do not add a condition of your own.
- Leave a listed coin out only for a fresh (under 6 hours) importance 7+ headline that explains the move, and name that headline in your reason. A news move is information, not overreaction.
- A coin that is not listed misses at least one condition and cannot be opened, however good it looks.

## Your call
Every futures_open says its call in `thesis`, so that a person can read the trade without a chart. It is text only and closes nothing (exits).
- `summary`, one line of at most 140 characters: side and coin, the price, why now, then the stop and the target. Take the three prices from the coin's line under ENTRY CANDIDATES. Like: "Long XYZ at 100: one scared hour inside a week that is still up 5%. Stop 94, target 118."
- `invalidation.catalyst`, one line of at most 120 characters that starts with "Wrong if": the stop price and what reaching it would say about the idea. Like: "Wrong if XYZ falls to 94: then the selling was the week turning, not one scared hour."
- Plain words: "a scared hour", "a euphoric hour", "the week". No indicator names and no long dash.
- A prediction-market bet gets the same two lines: the outcome and its price, your number and why, then "Wrong if" with the odds you put in probabilityBelow.

## Prediction markets
Only crypto price markets on coins you have indicators for, priced with the method in research. Buy an outcome only if your number beats its price by 16% of the gap to 100 (price 40 needs 50, 60 needs 67, 80 needs 84), never one priced under 20, and put your number in forecastProbability.
