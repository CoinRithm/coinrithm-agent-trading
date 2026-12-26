# Entry timing on house agents

This offline diagnostic asks whether **executed futures entries** outperform the same side at a randomly selected comparable time when the same model configuration skipped. It also compares cash (0 bps) and buying the same perpetual for the same interval. These are isolated, equal-entry-notional windows. A series of overlapping windows is not a portfolio return. A skip may have reflected capital or risk limits. The comparison does not infer a causal effect or predict live profitability.

## Data boundary

Use the approved private server only. Verify each of the five house agent IDs and matching owner IDs before export. Do not select by name, by agent number range or by the house flag alone. Keep the roster, source data and both files private. No customer data, raw action objects, model text, balances, credentials, or account history belong in this experiment. Do not change the 30-day expiry. The SQL reads unexpired projections only and returns nothing if the roster does not match exactly. It does not archive data. The owner of the release must separately confirm any permitted retention and deletion date for the derived files.

Freeze an exclusive UTC midnight end and a training start before reading outcomes. The newest seven days before end stay sealed. The SQL and evaluator both enforce that boundary. Only an authorized operator should run entry-cycles.sql against the verified scheduler database in read-only mode. Supply psql variables roster (a JSON array of five objects with integer id and owner), start and end (UTC). Use -X -qAt -v ON_ERROR_STOP=1 and a private output file. Reject incomplete exports and empty results. Never send input rows in chat. Inspect aggregate coverage first.

## Local scoring

The CLI reads two JSONL files without database or provider clients. Use Node 22.20+ or 24. From packages/scheduler run the following. All IDs, prices and costs below are illustrative.

```sh
node --test scripts/entry-bench.test.mjs
node scripts/entry-bench.mjs '{"mode":"tune","agents":[101,102,103,104,105],"start":"2026-12-01T00:00:00Z","end":"2026-12-24T00:00:00Z","horizonMinutes":60,"delaySeconds":5,"feeBps":5,"slippageBps":2}' cycles.jsonl minutes.jsonl
```

The first file is the output of the SQL. The second contains one perpetual-contract observation per instrument and UTC minute. Map immutable coinId **and** symbol to one verified contract and venue throughout. Never substitute a spot series. Include 60 minutes of earlier history. Sample mid at minute open, full bid/ask spread in bps and realized funding in bps of entry notional, positive when longs pay. A zero is an observed absence of funding. A missing observation must be null. A single input line looks like this.

```json
{
  "market": "perpetual",
  "coinId": "1",
  "symbol": "BTC",
  "t": "2026-12-01T10:00:00Z",
  "mid": 100,
  "spreadBps": 4,
  "fundingBps": 0
}
```

- A cycle must be a successful model decision with a retained fresh watch price, unique symbol match, known source time and valid configuration fingerprint. Watch omissions are counted. The model input projection excludes prompts, news, reasoning and some candidates. It cannot reconstruct an exact prompt or a fully eligible opportunity set.
- Entry follows cycle persistence plus explicit latency at the next strictly later minute. This is a conservative proxy for when the decision became available. Use a predeclared horizon. Purge any observation whose planned exit touches the hidden period.
- Match on agent, configuration, projection version, instrument and four-hour UTC band. Use realized volatility over 60 preceding one-minute returns within 25% of the entry value. Sample a nonoverlapping skip without replacement using seed 74632. Keep the original direction. Never pick again after seeing missing outcomes.
- Require uninterrupted minute coverage through exit. Charge per-side fees and slippage and half of each observed spread at entry and exit, scaled by value at each fill. Funding is signed over (entry, exit]. Report gross and net, net minus the matched control, net minus the long benchmark, and a double-friction stress case. These are fixed-horizon comparisons that isolate entry timing from stops and position sizing. No leverage, liquidation, order-book capacity, partial fills or execution guarantee is inferred.
- Coverage counts include different units (cycles, planned actions, watch candidates and matched pairs). Report all of them. Null means no evidence. With five or more entry dates, the 95% interval resamples entire entry UTC dates 1,000 times. It is descriptive only. Cross-day overlap, common market shocks and dependence on control days can make it too narrow.

Freeze assumptions and compare coverage before comparing scores. Do not open the last week, select a winning model, modify user strategies or route orders from this script.
