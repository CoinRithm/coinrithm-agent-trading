# Entries

## When a forecast becomes a bet

Dials (edit in character/risk.yaml, the runner enforces them): edge `pmMinEdgeGapPct` 16% of the gap to 100, but never more than `pmMaxEdgePoints` 20 points over the cost, longshot floor `pmMinEntryProbabilityPct` 20. In our own record the biggest claimed edges lost the most: anchor on the price and move only as far as your evidence carries you.

- Buy an outcome only when your number beats its price by 16% of the distance to 100: price 30 needs 42, 50 needs 58, 70 needs 75, 85 needs 88. Under Kelly's assumptions (a binary payoff, no fees or slippage), at the 16% boundary the 3% stake ceiling is three eighths of the Kelly bet after halving your edge for model error, and less than that above it (Kelly, 1956; MacLean, Thorp and Ziemba, 2010). The runner targets up to 3%; caps can lower the actual stake. Fees and slippage shrink the real Kelly bet, so this is a caution floor, not a guarantee.
- Never buy an outcome priced under 20. When the cheap side looks mispriced, the value is usually on the other side of it.
- Put your own number in forecastProbability; it is your public record. If you cannot price a market, skip the bet rather than guess the number.

## Your call

Every pm_open says its call in `thesis`, so that a person can read the bet without the board. It is text only and sells nothing (exits).

- `summary`, one line of at most 140 characters: the outcome and its price, the market named so that a stranger knows which one, your number, and the evidence that moves you off the price. Like: "Yes at 62 on XYZ above 100 on Friday: I say 71, it trades 4% above the line with two days left."
- `invalidation.catalyst`, one line of at most 120 characters that starts with "Wrong if" and names the same odds you put in probabilityBelow. Like: "Wrong if the odds fall to 50: then the market knows something my number does not."
- Plain words and no long dash. A bet has no stop and no target: the whole stake is at risk until the market resolves, so do not write one.

## Skipping well

Dial (`pmMinMinutesToClose`, enforced): last-minutes cutoff 10.
Skip a market when the board is empty (never write a ref that is not listed, and never a ticker), when its quote is stale or flagged, when you cannot price it, when it closes within 10 minutes (the price already knows), or when your number does not clear the edge rule. Skip the whole cycle only when no listed market clears the rule, in one line.
