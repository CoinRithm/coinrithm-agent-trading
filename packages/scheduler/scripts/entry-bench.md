# Entry timing on house agents

This offline diagnostic compares **executed futures entries** with two alternatives on the same asset and side. One draws from comparable times when the model skipped. The other draws from the training clock regardless of model activity. Both modes compare cash (0 bps) and holding long over the same interval. Only the perpetual mode models transaction costs. These are isolated, equal-entry-notional windows. A series of overlapping windows is not a portfolio return. A skip may have reflected capital or risk limits. The comparison does not infer a causal effect or predict live profitability.

## Data boundary

Use the approved private server only. Verify each of the five house agent IDs and matching owner IDs before export. The SQL also checks the five handle and owner combinations in src/houseRollout.ts and excludes the mechanical provider. Do not select by name, by agent number range or by the house flag alone. Keep the roster, source data and both files private. No customer data, raw action objects, model text, balances, credentials, or account history belong in this experiment. Do not change the 30-day expiry. The SQL reads unexpired projections only and returns nothing if the roster does not match exactly. It does not archive data. The owner of the release must separately confirm any permitted retention and deletion date for the derived files.

Freeze an exclusive UTC midnight end and a training start before reading outcomes. The newest seven days before end stay sealed. The SQL and evaluator both enforce that boundary. Only an authorized operator should run entry-cycles.sql against the verified scheduler database in read-only mode. Supply psql variables roster (a JSON array of five objects with integer id and owner), start and end (UTC). Use -X -qAt -v ON_ERROR_STOP=1 and a private output file. Reject incomplete exports and empty results. Never send input rows in chat. Inspect aggregate coverage first.

## Verify the files before interpreting results

Regenerate cycle exports made before the `position-v1` check. A successful response to a repeated futures open can carry the original position and `idempotentReplay: true` even when the action has no `executionReplayed` field. The exporter checks both markers and the result's `replayed` flag. It emits only the coin ID of a confirmed open position with a positive integer ID and the requested side. The evaluator checks that coin against the unique watch row. This counts additions to an existing position when they are fresh fills. It does not reconstruct the ledger.

The cycle footer must contain `"fillEvidence":"position-v1"`. Use the export script to generate it. Keep the price footer unchanged. Report `not_fresh_fill` (including rejected, repeated and ambiguous replay outcomes) and `unverified_fill` (missing or inconsistent position evidence) alongside eligible entries. Historical cycles missing the returned position cannot establish a fresh fill for this comparison.

Use the matching SQL scripts and CLI revision together. Run each SQL file with psql's `-f` option, wait for a successful exit and preserve the final JSON line. Both SQL scripts emit a footer with the [psql row count](https://www.postgresql.org/docs/current/app-psql.html#APP-PSQL-VARIABLES), file kind, requested start and exclusive end. The end includes the seven days withheld from the data. A separate perpetual data producer must also write a footer once its source has completed successfully. For example, a file with 244 minute observations ends with this line.

```text
{"entryExport":"perpetual","rows":244,"start":"2026-12-01T00:00:00Z","end":"2026-12-24T00:00:00Z"}
```

The CLI checks both files and reports `exportRows` excluding footers. Regenerate older files at the source. Never count a possibly interrupted local copy and add its own footer. A missing row can reverse the measured return even when every remaining line parses. In the synthetic test, omitting the last losing entry changed the mean from −168.865 to +80.91 basis points.

This detects interrupted transfers and accidental file mix-ups. Matching counts do not prove source coverage, roster identity, authenticity or completeness of the retained history. Check those separately. The in-memory `evaluate` function takes already decoded rows for tests. Use the CLI for file checks.

**Reproducing a run.** The CLI also reports `exportSha256` for the two complete files. For comparisons on identical inputs, copy that entire object into the next CLI options as `expectedExportSha256`. Supply both `cycles` and the selected market (`paper-hourly` or `perpetual`). Keep these hashes private. A missing key, an extra key or a changed byte in either file, including the footer or line endings, stops the pinned run without a report. This checks file identity only. Keep the roster order, code revision and time assumptions fixed when comparing cohorts.

An unpinned re-export of the same dates can lose early prices as the rolling history expires. Even a change confined to the warm-up hours can remove matches and change later seeded selections. Treat changed inputs as a new sample. Never extend retention to make the check pass.

## Check what the matched sample leaves out

Start with `openEvidence`. Each planned futures open after the cycle, cohort and time checks contributes to exactly one count. The counts sum to `stats.plannedOpens` and `eligible` equals `entryCoverage.eligible`. Missing counts mean zero. This separates excluded opens from skipped watch candidates in the broader `exclusions` totals.

- `not_fresh_fill` covers rejected, unexecuted or replayed actions and missing confirmation flags. A missing or mismatched fill coin on a unique watch row counts as `unverified_fill`.
- `missing_watch_truncated` means the symbol was absent and the projection omitted at least one watch item. The missing symbol may never have been watched. Keep it separate from `missing_watch`, `duplicate_watch` and `invalid_side`.
- For a confirmed fill with an unambiguous watch row, count the first problem in this order — asset or price, freshness status, reported age, timestamp validity, future timestamp, stale timestamp. Never infer a missing price or relax the two-minute window.

Here `future_time` means the watch price is newer than the recorded account `asOf`. The observation builder normally takes that timestamp from the trade sync cursor. A separate market request can return a newer price before the model runs. This exclusion alone cannot establish that the agent saw future data. The benchmark keeps the earlier cutoff because the receipt lacks a separate observation completion time.

Read `entryCoverage` first, both overall and for each roster slot. The existing `all` result describes only complete matched pairs. An entry can have a measured loss even when no comparable skip exists. A positive matched result can therefore coexist with losses across the broader sample.

- `eligible` counts fresh executed opens with a validated decision, asset, watch price and time window after the cohort and holdout checks. Earlier exclusions still apply.
- `scored` includes every eligible entry with a measurable outcome. `unavailable` counts missing own outcomes by reason. These counts sum to `eligible`. Missing outcomes never count as zero returns.
- `outsidePairs` isolates measured outcomes excluded from the paired comparison. `outsideReasons` distinguishes missing prior history, no suitable skip and unusable control paths. Its counts sum to `outsidePairs.entries`. Together, `all.pairs` and `entryCoverage.outsidePairs.entries` sum to `entryCoverage.scored.entries`. Within a roster slot, use that slot's `pairs` instead of `all.pairs`.
- Use only matched pairs for differences against skipped decisions. Compare their entry returns with the broader scored sample before drawing conclusions. Disagreement can signal selection effects. The hourly mode measures gross direction only. Neither mode estimates account performance.

## Compare with a random time

Use `sameEntries.all` to compare all alternatives on exactly the same executed opens. Its `meanBps` reports actual performance, cash, a long position, the matched skip and a random time. Each `vs` field subtracts that alternative from actual performance before rounding. Check `sameEntries.basis` for net perpetual returns or gross hourly direction. Use `sameEntries.byRosterSlot` for individual agents.

Read `coverage` and `entryUtcDays` with these means. Only `both` contributes to the means and day count. If no entry has both controls, every mean is null. The four counts partition the scored entries. Missing actual outcomes appear separately in `entryCoverage.unavailable`. Verify these totals for each sample.

- `both + skipOnly` equals `all.pairs`.
- `both + randomOnly` equals `randomTime.all.pairs`.
- Adding `both`, `skipOnly`, `randomOnly` and `neither` gives `entryCoverage.scored.entries`.

Keep the broader estimates alongside this comparison. In one synthetic example, two entries beat random timing by 100 bps on average. Only one entry had a matched skip. That entry trailed both alternatives by 100 bps. The difference came from which entries were measurable. The smaller sample can also be selective.

**Check repeated exposure.** Compare `sameEntries.all.meanBps` with `sameEntries.all.equalWindows.meanBps`. Both use only fills with both controls. The first gives each fill one vote. The second averages the fills and their original controls within each instrument and entry time, then gives each window one vote. The horizon is fixed. Two agents entering the same market at the same time share a window even on opposite sides. The per-slot calculation groups only that slot's fills.

Report `windows`, `repeatedWindows` (two or more fills) and `maxFills` with the means. With no common sample the counts are zero and the means are null. In a synthetic check, two fills gaining 200 bps on one move and one losing 300 bps on another averaged +33.33 bps per fill and -50 bps per window. Partially overlapping windows, shared controls and related assets can still move together. Neither count measures independent observations.

The random control uses the following rules.

- Draw one time for each eligible entry before loading prices. Seed 74634, cycle, asset identity and side determine the draw. Shared entries keep the same draw across cohorts with the same time assumptions. No raw identifiers appear in the report.
- Sample from the minute or hourly grid starting strictly after the training start plus the configured delay. The control must exit strictly before the hidden week. Exclude every window touching the actual trade, including shared endpoints. The same side, horizon and cost assumptions apply. Different entries can draw the same control.
- Missing control prices or costs leave a gap in `randomTime.entryCoverage`. Never redraw. Report the two pair counts, coverage, entry days and `randomTime.controlUtcDays` together. The day interval groups by actual entry day. Reused control days can make it too narrow.
- These times need no model decision, volatility history, account capacity or known listing at that moment. This measures timing against the clock. It cannot establish that the agent was able to trade then. Use the matched skips separately to check more comparable opportunities.

## Separate constrained skips

Run both comparisons on the same export with the same horizon and seed. The default cohort, "all", includes decisions where the agent may have had no capacity. In a second run add `"cohort":"flat-start"` to the JSON options to restrict both sides to enabled agents with positive available cash, no existing futures positions, at most one action and a verified remaining or unlimited daily risk allowance on the same UTC day. Report the exclusions and pair counts alongside the default result, even if this leaves zero pairs.

The SQL derives flags without exporting amounts or positions. No open futures positions rules out adding to an existing holding or occupying the last slot. Positive cash alone cannot prove sufficient margin for a particular size. The projection omits some entry filters including venue reference eligibility. Controls remain hypothetical. Neither cohort can identify a causal effect.

## Perpetual scoring

Run `npm run test:entry-bench` in `packages/scheduler` to check the evaluator with synthetic fixtures only. The scheduler CI job runs these Node tests after Vitest checks runtime coverage. Neither check requires a private benchmark export.

The CLI reads two JSONL files without database or provider clients. Use Node 22.20+ or 24. From packages/scheduler run the following. All IDs, prices and costs below are illustrative.

```sh
node --test scripts/entry-bench.test.mjs
node scripts/entry-bench.mjs '{"mode":"tune","agents":[101,102,103,104,105],"start":"2026-12-01T00:00:00Z","end":"2026-12-24T00:00:00Z","horizonMinutes":60,"delaySeconds":5,"feeBps":5,"slippageBps":2}' cycles.jsonl minutes.jsonl
```

The first file is the output of the SQL. The second contains one linear perpetual-contract observation per instrument and UTC minute. Map immutable coinId **and** symbol to one verified contract and venue throughout. Never substitute a spot series. Include 60 minutes of earlier history. Sample mid at minute open and the full bid/ask spread in bps.

For `house-entry-timing-v2`, supply the realized venue rate in basis points as `fundingRateBps` and the settlement mark in the same quote units as the mid as `fundingMarkUsd`. A rate of 0.001 in fractional units is 10 bps. Positive rates mean longs pay. Use zero only for an observed zero payment or a verified minute without settlement. Use null for unknown rates. A missing or invalid mark at a nonzero settlement excludes that window as `missing_funding_mark`. Regenerate any older minute files carrying `fundingBps` from source. Renaming that field cannot recover the mark.

Each settlement contributes `fundingRateBps × fundingMarkUsd / entryMid` bps to the cost for a long. Reverse the sign for a short. A 10 bps settlement at 150 costs 15 bps for an entry at 100 and 12 bps for an entry at 125. The benchmark requires historical evidence for this calculation. A single settlement observation looks like this.

```json
{
  "market": "perpetual",
  "coinId": "1",
  "symbol": "BTC",
  "t": "2026-12-01T10:00:00Z",
  "mid": 100,
  "spreadBps": 4,
  "fundingRateBps": 10,
  "fundingMarkUsd": 100.05
}
```

- A cycle must be a successful model decision with a retained fresh watch price, unique symbol match, known source time and valid configuration fingerprint. Watch omissions are counted. The model input projection excludes prompts, news, reasoning and some candidates. It cannot reconstruct an exact prompt or a fully eligible opportunity set.
- Entry follows cycle persistence plus explicit latency at the next strictly later minute. This is a conservative proxy for when the decision became available. Use a predeclared horizon. Purge any observation whose planned exit touches the hidden period.
- Match on agent, configuration, actual provider and model, projection version, instrument and four-hour UTC band. Use one cycle export per comparison. The route number is an anonymous rank internal to that export and can change between exports. Unknown routes are excluded. Results by roster slot follow the input agents array in order. Use realized volatility over 60 preceding one-minute returns within 25% of the entry value. Sample a nonoverlapping skip without replacement using seed 74632. Keep the original direction. Never pick again after seeing missing outcomes.
- Require uninterrupted minute coverage through exit. Charge per-side fees and slippage and half of each observed spread at entry and exit, scaled by value at each fill. Funding is signed over (entry, exit]. Report gross and net, net minus the matched control, net minus the long benchmark, and a double-friction stress case. These are fixed-horizon comparisons that isolate entry timing from stops and position sizing. No leverage, liquidation, order-book capacity, partial fills or execution guarantee is inferred.
- Coverage counts include different units (cycles, planned actions, watch candidates and matched pairs). Report all of them. Null means no evidence. With five or more entry dates, the 95% interval resamples entire entry UTC dates 1,000 times. It is descriptive only. Cross-day overlap, common market shocks and dependence on control days can make it too narrow.

## Hourly reference prices

Use this separate mode to check direction when the execution history is too short. Five-minute book snapshots cannot supply one-minute spreads. Funding estimates cannot replace paid funding. The API's migration 254 retains hourly aggregate prices for one calendar month plus four hours. Verify actual coverage before use.

On the authorized API database use entry-hourly.sql in the same read-only psql format, with the same UTC start and end. Supply assets as a JSON array of unique verified coinId and symbol pairs, for example `[{"coinId":"1","symbol":"BTC"}]`. Use actual Coin.ucid and exact symbol values. A missing or mismatched asset invalidates the export. The query honors priceHistoryValidFrom and includes 25 hours before the first observation hour. Run the same private cycle projection as above.

```sh
node scripts/entry-bench.mjs '{"mode":"tune","market":"paper-hourly","agents":[101,102,103,104,105],"start":"2026-12-01T00:00:00Z","end":"2026-12-24T00:00:00Z","horizonMinutes":240,"delaySeconds":5}' cycles.jsonl hours.jsonl
```

- Predeclare a whole-hour horizon. For example, use four hours as the primary comparison and label a 24-hour check as secondary. Keep the same holdout and use 24 open-to-open returns from **closed hours only** for volatility matching. The current hour is excluded because its first tick can arrive late.
- Use the first recorded USD price of the next strictly later UTC hour after persistence and delay, then the open a fixed number of hours later. Each leg needs an unbroken series of prices through exit. Reject null or positive volumeMissingVenues. A zero means the rollup had a complete volume sample. It cannot prove every constituent tick arrived or that the price was executable. Historical candles may have been corrected.
- The hourly report gives signed gross direction, same-side skip movement, their difference (delta), the long movement and the difference against long. No fees, funding, spread, slippage, leverage or net performance. Never pool hourly reference results with perpetual results. Multiple decisions can refer to the same hour. Report matched pairs and distinct entry dates together.

Freeze assumptions and compare coverage before comparing scores. Do not open the last week, select a winning model, modify user strategies or route orders from this script.
