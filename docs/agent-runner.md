# Agent runner (`coinrithm-agent`)

Author and **self-host** a CoinRithm paper-trading agent from a single folder.
You write the agent's strategy and caps in plain markdown + YAML; the runner
compiles it, then runs an `observe → decide → validate → act` loop that asks
_your_ model (bring-your-own key) for structured decisions and executes only the
ones that pass your hard caps — against the CoinRithm **paper** API.

This ships **inside [`@coinrithm/mcp-trading`](https://www.npmjs.com/package/@coinrithm/mcp-trading)**
as the `coinrithm-agent` binary (alongside the `coinrithm-mcp` server) — it is
not a separate package. The CoinRithm **hosted scheduler** runs this same engine
for you (managed); you can also self-host it.

### 0.7.9 reliability fixes

npm **0.7.9** was published and verified on September 15, 2026. Its downloaded
archive matches the reviewed release. Completed-action memory requires `accepted` and `executed`;
failed or uncertain writes remain attempts. A complete direct NVIDIA
500/502/503/504 response can be retried once on the same route within the
original deadline, without retrying a trading write. Frozen settlement residue
down to -1e-8 is normalized for sizing only after independent reads agree;
negative available cash remains invalid. The private numeric input projection
also retains nested indicators and context movers. See the
[package changelog](../packages/mcp-trading/CHANGELOG.md) for the release scope.

The same release fixes missing-header retry delays and replaces state files
atomically. `eject` now preserves explicit hourly-budget and capital-sizing
policies. Periodic PM evaluation respects the hourly budget; existing
position-management and explicit always-on exemptions still apply.

Each runner API operation has a **30-second total deadline** covering response
headers, body reads and all 429 backoff waits. The hosted scheduler uses the
same client. An expired deadline returns `status: 0` with `request_timeout`;
caller cancellation returns `request_aborted`. These results do not confirm
whether a submitted write reached the server, and the client does not replay
them automatically. This is a per-operation deadline, not a whole-cycle limit
or a change to model-provider timeouts.

Code embedding `CoinRithmClient` can set `requestTimeoutMs` (a positive integer
up to 2,147,483,647) and pass a caller `signal`. The CLI uses the default.
A long `Retry-After` is never shortened to fit: the operation expires before
another attempt when the wait exceeds the remaining time.

```mermaid
flowchart LR
  Read[Observe and sync] --> Gate{Evaluation due and budget available?}
  Gate -->|No| Skip[Record skip]
  Gate -->|Yes| Model[Model proposes]
  Model --> Validate[Validate caps and quotes]
  Validate --> Act[Execute eligible paper actions]
  Act --> Save[Persist state and outcome]
```

Hosted provider admission adds shared request, token, concurrency and cooldown
checks before a model call. A local admission denial says why the call was
deferred; it does not establish provider health.

> ## 🧪 Paper trading only — not financial advice
>
> Every order this places moves **virtual funds** (50,000 mUSD). Nothing here
> touches real money, a real exchange, or a brokerage. The runner trades
> **spot, futures, and prediction markets** (see [Venues](#venues)). You are
> responsible for what your agent does.

## Use

```bash
# Installed with the package:
npm install -g @coinrithm/mcp-trading      # gives you `coinrithm-mcp` + `coinrithm-agent`
# or one-off:
npx -p @coinrithm/mcp-trading coinrithm-agent <command>
# or from this repo:
cd packages/mcp-trading && npm install && npm run build
node dist/agent/index.js <command>
```

## Quickstart

```bash
# 1. Scaffold a folder-of-one agent (one agent.md, safe conservative preset)
coinrithm-agent new my-agent --template momentum-futures --preset conservative

# 2. Check it compiles + validates (also: --hosted to require the policy blocks)
coinrithm-agent validate my-agent

# 3. See the resolved spec, provenance, and file hashes
coinrithm-agent inspect my-agent --json

# 4. Freeze the resolved spec to meta/manifest.lock.json (reproducibility)
coinrithm-agent lock my-agent

# 5. Run ONE cycle in dry-run (reads + plans, writes NOTHING)
COINRITHM_API_KEY=crk_live_… ANTHROPIC_API_KEY=sk-ant-… \
  coinrithm-agent run my-agent --once --dry-run

# 6. When you trust it, let it place paper trades (loops on the skill's cadence)
COINRITHM_API_KEY=crk_live_… ANTHROPIC_API_KEY=sk-ant-… \
  coinrithm-agent run my-agent --live
```

**Dry-run is the default.** A write happens only with `--live` (or `LIVE=1`).

## Environment

| Var                                                     | Required            | What                                                                                                                                                                         |
| ------------------------------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `COINRITHM_API_KEY`                                     | yes (for `run`)     | your `crk_live_…` paper key. Used for reads + paper writes.                                                                                                                  |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` / `GROQ_API_KEY` | yes (for `run`)     | the model key for the provider named in the agent. **Keys come from the env only — never from an agent file.**                                                               |
| `NVIDIA_API_KEY` / `GEMINI_API_KEY` / `MODEL_API_KEY`   | for those providers | `nvidia` reads `NVIDIA_API_KEY` and `gemini` reads `GEMINI_API_KEY`, each falling back to `MODEL_API_KEY`; `openai-compatible` reads `MODEL_API_KEY`, then `OPENAI_API_KEY`. |
| `COINRITHM_API_URL`                                     | no                  | override the API base URL (defaults to production).                                                                                                                          |

`new` / `validate` / `inspect` / `lock` / `eject` need **no keys** — they only
touch local files.

## Commands

| Command                                                                       | Does                                                           |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `new <dir> --template momentum-futures --preset conservative\|balanced\|bold` | scaffold a folder-of-one agent                                 |
| `validate <path> [--hosted\|--self-host]`                                     | compile + check (hosted requires the policy blocks)            |
| `inspect <path> [--json]`                                                     | resolved config + provenance + content hashes + validation     |
| `eject <agent.md\|dir>`                                                       | explode a folder-of-one into the decomposed folder (same spec) |
| `lock <path>`                                                                 | write the frozen `meta/manifest.lock.json`                     |
| `run <path> [--once] [--live] [--dry-run] [--state <file>]`                   | run the loop (dry-run by default)                              |
| `record <path> --out <dir> [--cycles N] [--every 5m]`                         | record bench inputs (reads only, no model call)                |
| `bench --corpus <dir> --variant a=<path> --variant b=<path> [--repeats 3]`    | compare agent variants on recorded inputs (never writes)       |
| `label --corpus <dir> [--horizon-hours 24] [--overwrite]`                     | write price outcome labels after each asOf (reads only)        |

## Examples

Two ready-made, validated agent folders live in
[`examples/agents/`](../examples/agents) — a folder-of-one (`momentum-futures/`)
and its decomposed, ejected + locked twin (`momentum-futures-decomposed/`). Copy
one to start.

## Folder-of-one vs the ejected folder

The smallest valid agent is a **single `agent.md`** (frontmatter config + a
plain-language strategy body). When you want fine-grained control, `eject` it
into a directory that resolves to the _same_ spec:

```text
my-agent/
  agent.md                 # the keystone (extends runtime.yaml, $ref's the caps)
  runtime.yaml             # model + cadence (no secrets)
  character/
    thesis.md  persona.md  # prose the model reads
    entries.md exits.md sizing.md research.md  # optional strategy prose
    risk.yaml              # HARD caps the runner enforces
    limits.yaml abstention.yaml
  safety/killSwitch.yaml   # circuit-breakers (override the model)
  functionality/coinrithm.yaml   # API version pin
  meta/manifest.lock.json  # frozen resolved spec (generated)
```

The machine-read config (YAML/frontmatter) and the prose the model reads
(markdown bodies) never cross: the runner reads only the config, the model reads
only the prose. Secrets are never permitted in any file (scanned, fail-closed).

In package version 0.7.14 and later, the four optional strategy sections match
Studio's entry, exit, sizing and research editors. They are assembled in that order
after `persona.md`, before tactic skills and the journal; `guards.md` remains
last. Absent sections leave existing bundle behavior unchanged. `sizing.md`
is model guidance; enforced caps still come from the YAML configuration.

## Enforced execution controls

The runner enforces configured execution limits on proposed actions. These
controls bound exposure; they cannot guarantee strategy adherence or profitable
decisions. Model-reported confidence is not independent evidence of correctness.

- **Caps live in the runner, not the model.** Every proposed action is
  re-validated against the spec's caps (leverage, per-trade + aggregate open
  margin, max positions, writes/day, writes/cycle, daily-loss, min-confidence,
  required side-aware stop-loss, quote eligibility + freshness, poll-before-write,
  available cash). A model that proposes over a cap is rejected.
- **Daily loss across venues.** The runner uses net realized paper P&L from
  the active actor and wallet's closed spot, futures and prediction trades.
  At or above the loss limit it refuses new futures positions, spot buys and
  prediction entries. The UTC close or settlement date determines the day.
  A late result for yesterday still affects session drawdown. A refunded void
  and a spot buy with no realized result contribute zero. This measure only
  includes amounts returned by the closed-trade feed. Funding and partial
  closes on still-open positions can be absent.
- **Incomplete reads.** If the runner cannot confirm a complete open book,
  it retains that book's saved exit rules and blocks additional exposure.
  A confirmed empty book clears its old rules. Verified reductions still
  follow the normal write, freshness and kill-switch checks. A failed
  mandatory poll still skips writes. An invalidated prediction thesis is
  advisory because this runner has no prediction close action.
- **Trade history and upgrades.** A new state starts at UTC midnight. An
  older futures-only cursor replays from the earlier of that cursor and
  midnight once, rebuilding today's result. Keep the existing state file
  with the same agent and paper wallet. The runner checks returned numeric
  identities on subsequent cycles. It retains the latest 500 trade identities
  and amounts to handle overlap and corrections returned by the API. Legacy
  state has no historical amounts per ID, so it cannot reconstruct every
  prior session correction.
- **If you see `risk_read_incomplete`**, check the reason in the runner log.
  A full 100-row response triggers one retry per venue from the same cursor.
  If a venue is still at 100 and all of them closed today, or a result is
  pending or malformed, the runner holds the cursor and blocks new exposure.
  A pending result can clear on the next poll, a full day clears after UTC
  midnight. If the full page reaches back before today, today's loss is
  complete: the runner books those 100 and logs that older ones were not read.
  With a drawdown limit it then holds new exposure, because that limit rests on
  the whole session. Closing stays possible. The hold ends when the limit is 0,
  or when you have checked the older results yourself and remove `sessionGap`
  from the state file. Keep the file itself. Deleting it could lose exit rules
  or reset safety counters.
- **Hosted agents.** Agents that ran before this change keep their first risk
  reads (closed futures only, counted when first seen) until their owner
  accepts the new ones. The same holds for the corrected prompt: until then
  such an agent is asked exactly what runner 0.7.21 asked. House agents use
  the new ones.
- **Quote-gated.** No open executes without a runner-fetched, eligible, **fresh**
  quote (missing freshness is treated as not-fresh).
- **Required evidence fails closed.** Failed required reads, invalid decisions
  and missing eligible quotes block the affected action. Optional enrichment
  can be absent. A failed write response may mean the server accepted the
  action but the response was lost; transport failures are not automatically replayed.
- **Kill-switch.** Drawdown (realized + unrealized), consecutive model failures,
  consecutive reject cycles, or rate-limit pressure disable the agent. The
  positive model-failure threshold is floored at **10**, so values from 1 to 9
  are raised to 10. `maxConsecutiveModelFailures: 0` disables this threshold;
  the other configured controls still apply.
- **Retry and restart protection.** Idempotency keys are deterministic per intent
  and advance only on confirmed success. File-backed live runs save their run
  identity before execution; a corrupt state file refuses to run, and a per-agent
  CLI lock prevents two runners racing one file. Deduplication also depends on
  the execution service honoring the key. This is not an exactly-once guarantee.
- **Refusal feedback (0.7.17 and later).** The next prompt lists up to five
  actions refused in the previous validated decision, with the rejection code
  and a short reason, so the model fixes the cause instead of resubmitting. An
  explicit server refusal of a stop/target update is included; timeouts and
  server errors are not, because they do not prove that nothing happened.
- **Take-profit repair.** A missing or wrong-side futures take-profit is
  replaced with a target off the stop. Under `capitalSizing`, a correct-side
  target inside `minRewardRisk` is widened to that floor (0.7.17 and later),
  never narrowed. The requested and applied targets are kept in the cycle
  record as `takeProfitRepair`.

## Opportunity-report outcomes

Opportunity capture records abstentions, forecasts without a trade and expired
PM quotes. Reporting is best effort and does not change trading decisions. The
reporter invokes the report method at most once per cycle, latching before it
waits for the response. The API client's existing retry policy is unchanged.

For engine consumers, `CycleResult.opportunity` is present only after a successful
API result. `CycleResult.opportunityReport` also preserves unconfirmed attempts:

| Outcome      | Meaning                                                                                                 |
| ------------ | ------------------------------------------------------------------------------------------------------- |
| `confirmed`  | The API returned `ok: true`.                                                                            |
| `http_error` | The API returned an unsuccessful HTTP response; `status` contains its code. Delivery is unconfirmed.    |
| `unknown`    | A transport failure or exception left delivery unknown; `status` is `0`. This does not prove rejection. |

The report contains the attempted `opportunity` payload, outcome and status.
Neither API error bodies nor exception details enter these diagnostics. Dry-run
cycles, disabled capture and cycles without a reportable opportunity omit both
fields. The runner does not add reporting retries or mark a failed report as a
confirmed submission.

## Capabilities and the event-driven gate

`capabilities:` in `agent.md` controls what each cycle's observation carries —
and whether the agent ever wakes at all. The runner is **event-driven by
default**: a model call is spent only when a deterministic scan flags a real
setup, a position is open, or an eligible PM market is on the board. Those
setups are computed **from indicators**, so an agent without
`capabilities: [indicators]` on a flat tape has nothing to fire on and
heartbeats forever without a single model call. Declare at least
`[indicators]` (the scaffold now does). Optional extras: `universe_scan`
(each cycle also discovers the market's top 24h gainers beyond the watchlist,
promoted into tradable candidates under the same risk caps and blocklist) and
`news` (recent high-importance items for the agent's coins, discovered movers
included). `websearch` is reserved — accepted by the validator but not yet
implemented; declaring it does nothing today.

`whale_context` is an opt-in, post-gate prediction-market context read available
in the hosted scheduler and published package version 0.7.15. It is fetched only
when `pm` is in the venue scope and the cycle will call a
non-mechanical provider. The runner joins a bounded public tape sample to the
cycle's own PM markets/positions, and may fetch up to two validated public
wallet movement summaries. It never widens candidates or bypasses risk checks.
`available`, `partial` and `unavailable` status are explicit; an empty sample does
not prove no activity. Hosted owners can enable it in Agent Studio under Risk &
caps. Earlier package version 0.7.14 does not include it.

An agent with `spot` in its venues also sees its resting orders and the coins it
owns: free quantity, what its own sell orders reserve, average cost and value.
The runner looks the coins up only when it is about to ask the model, with one
wallet request per coin on the watch list (at most 20), and not at all when the
portfolio shows no coins. Owned coins it did not find are given as one total.

Also inactive: the four `abstention` booleans (`onStaleData`, `onWeakSignal`,
`onMissingQuote`, `onInsufficientBalance`) parse and default to `true`, but no
code path branches on them. Freshness, quote and balance checks still apply;
`onWeakSignal` does not define a measurable signal threshold. `validate` and
`inspect` warn when these fields or `websearch` are explicitly declared.
`inspect --json` exposes the same `warnings` array. Existing bundles remain
loadable. Only `abstention.minConfidence` is an active abstention setting.
`trigger.timezone` is informational as well: `maxTradesPerDay` and
`maxDailyLossMusd` count per UTC day and reset at 00:00 UTC, so `validate` and
`inspect` warn when a timezone other than UTC is declared.
`triggerPolicy:` in `agent.md` IS load-bearing: it tunes the event-driven gate
(`mode`, `skipLlmWhenNoTrigger`, `alwaysManageOpenPositions`,
`maxLlmCallsPerHour`, `debounceMinutes`, `pmEvalCooldownMinutes`,
`oncePerCandle`).

## Trading costs: candle size, stop distance and one look per candle

Fees and slippage are a fixed share of the position. The closer the stop, the
larger the position for the same risk, and the more of that risk goes to costs.
We simulated 512 simple rule sets on the 30 most traded perpetual contracts of
December 2024 for two years (December 2024 to November 2026), with 5 bps fee and
1 bp slippage per side and paid funding. All 96 rule sets with an average stop
inside 1% of the price clearly lost, and 87 of 92 at 1 to 2%. Beyond 2% it was
45 of 324, and most results were too close to zero to call. Five came out
clearly ahead. Among 512 rule sets without any edge, luck alone would show about
13 of those, so none is a proven strategy.

Six optional settings act on this. Absent means unchanged behaviour:

```yaml
data:
  indicatorRange: 1M # 1D = 5-minute candles (default), 1W = 15m, 1M = 1h, 3M = 4h
signals:
  pullbackAtr: 1 # 0.1 to 5, flag a trend that is back within this many atr14 of EMA50
risk:
  minStopDistancePct: 2 # 0.1 to 20, percent of the price
  minStopDistanceAtr: 6 # 0.5 to 20, times the coin's atr14; the wider of the two counts
  targetR: 3 # 0.5 to 10, times the distance between entry and stop
  holdToStopOrTarget: true
triggerPolicy:
  oncePerCandle: true
```

- `data.indicatorRange` picks the candles behind every indicator and setup. The
  API returns closed candles only.
- `risk.minStopDistancePct` is the closest stop of a new `futures_open`. The user
  prompt prints it as a price per coin. A closer stop is moved out to it (0.8.1
  and later; it was refused before) and the target by the same factor, so the
  trade keeps its reward for the risk. A capital policy sizes the position by the
  new stop; without one the size stays what the model asked for, inside your
  margin limits. The cycle record keeps what the model asked for as
  `stopRepair`. If the price runs away before the quote, the open is refused
  (`stop_too_close`). An add carries no stop and is not checked.
- `risk.minStopDistanceAtr` sets the same floor in the coin's own candle ranges,
  so calm and wild coins get stops of the same meaning. Without a usable atr14
  no new futures position opens on that coin. With either floor, a thesis price
  level inside the distance is dropped with a note, because it would close the
  trade like a tight stop; the time stop and the real stop stay.
- Both floors also bind the stop of an open trade: `futures_set_sltp` may not
  move it closer to the price than the floor (`stop_too_close`, the current stop
  stays). Moving it away, repeating it or adding a missing stop is allowed.
- `risk.targetR` sets the target of every new futures trade at that multiple of
  the distance between the quoted entry and its stop. The runner places it,
  whatever the model proposes, as the Studio's strategy test does. It takes the
  place of a capital policy's `minRewardRisk`, which judges targets the model
  picks; the target only has to pay both fees. A short whose target would lie
  below zero is refused (`reward_risk_out_of_reach`). A new position needs a
  stop, also without `requireStopLoss` (`missing_stop_loss`); an add keeps the
  levels of the open trade.
- `risk.holdToStopOrTarget` leaves a futures trade alone once it has a stop and a
  target. The runner refuses `futures_close` and `futures_set_sltp` on it
  (`held_to_stop_or_target`), and an open trade like that does not wake the
  model. Its stop, its target and a fixed limit of 30 days still close it, and so
  do your kill switches. A price level or a shorter time stop the model writes in
  its thesis is dropped with a note. Trades that were open before you set it are
  covered too, and their own exits count again when you turn it off. A trade
  without a stop or a target stays manageable.
  The test above never closes a trade early, so this keeps a live record
  comparable with it. Whether closing by hand costs money is open.
- `signals.pullbackAtr` adds a flag for a standing EMA20/EMA50 trend whose price
  came back to EMA50. The price then sits under EMA20, so the trend read raises
  no flag and an agent that enters on pullbacks is never asked.
- `triggerPolicy.oncePerCandle` lets the model judge each coin once per closed
  candle, for new entries and for routine reviews of a held position. A flag
  stands for as long as its candle is the latest, so without this a model is
  asked about the same candle every cycle until it says yes. A refused or failed
  proposal gets one more try; after that a new entry on the coin is refused
  (`candle_already_judged`) until the next candle closes. Stops, targets and
  stated invalidations keep running every cycle, and prediction markets keep
  their own `pmEvalCooldownMinutes`. A coin without candle times never waits.

## Binding entry conditions and strategy prose

`risk.entryPredicates` turns an entry rule into conditions the runner checks
itself. A rule written only in prose is judged by the model, and models misread
plain numbers: in the first hour of the hourly house rules, five of nine answers
did, some skipping complete setups and some opening at an RSI of 62 under a rule
that says 50 or less.

```yaml
risk:
  # Keep the rest of your required risk settings.
  entryPredicates:
    # Longs only while Bitcoin's own week is not negative.
    - { side: long, symbol: BTC, metric: change7d, operator: gte, threshold: 0, maxAgeSeconds: 1800 }
    - { side: long, metric: change7d, operator: gte, threshold: 3, maxAgeSeconds: 1800 }
    # Read from the last closed candle of data.indicatorRange.
    - { side: long, metric: ema20AboveEma50, is: true }
    - { side: long, metric: ema50DistanceAtr, operator: lte, threshold: 1 }
    - { side: long, metric: rsi14, operator: lte, threshold: 50 }
```

| Condition | Written as | What it reads |
| --- | --- | --- |
| `change1h`, `change24h`, `change7d` | `operator`, `threshold` (percentage points), `maxAgeSeconds` | the coin's price change |
| `rsi14` | `operator`, `threshold` (0 to 100) | RSI of the last closed candle |
| `ema20DistanceAtr`, `ema50DistanceAtr` | `operator`, `threshold` (0 or more) | how far the close is from the average, on either side of it, in units of `atr14` |
| `ema20AboveEma50`, `aboveEma20` | `is: true` or `is: false` | trend, and the side of the average the close is on |
| `brokeRecentHigh`, `brokeRecentLow` | `is: true` or `is: false` | whether the close is at or beyond the high or low of the 20 candles before it; a wick is not enough |

Operators are `gte` and `lte`, both inclusive. Up to 16 conditions are allowed,
and every condition of a side must hold. `long` also applies to spot buys.
Prediction-market bets and everything that reduces risk are outside this policy.

`symbol` measures another coin than the one you trade. The runner reads such a
coin even when it is not on the watchlist. It is evidence only: the agent cannot
trade it. Bitcoin conditions count only when the coin that was read is Bitcoin
itself.

Missing, non-finite or stale evidence rejects the entry, and the age includes
the time spent waiting for the model. A price change needs `maxAgeSeconds`. A
candle reading always comes from the latest closed candle, never from an older
one; `maxAgeSeconds` is optional there and counts from the candle's close. A
break condition also needs all 20 candles before the last one: with one missing
there is no evidence either way.
Candle conditions need the `indicators` capability. Invalid policies fail
validation and runtime checks.

**What changes for the model.** Flagged setups on a side the conditions forbid
are left out before the model is asked, so they cost no call. On a side with at
least one candle condition the general flags (breakout, uptrend and so on) are
replaced by one flag, `entry_rule`, for each coin that meets every condition. The
prompt then lists those coins under `ENTRY CANDIDATES`, the smallest 24-hour move
first, with the closest stop and the nearest target the runner accepts. When no
coin qualifies, or none can be opened, the model is not asked about new entries
at all. A coin cannot be opened when the slots or the capital are used up, when it
lies outside the agent's [market boundaries](#market-boundaries-universe), or when
its futures reference is missing or stale. The conditions are checked once more
just before each trade.

When complete setups are all that woke the model, it is asked about them alone: it
sees those coins, the news, the account and whatever it still has to manage. The
other coins and prediction markets are left out. Prediction markets keep their
regular look (`triggerPolicy.pmEvalCooldownMinutes`), which such a question does not
postpone.

The model may leave out a listed coin, but it has to name it. When an answer does
nothing and names none of the listed coins, the runner asks once more in the same
cycle and uses the second answer. That call counts toward `maxLlmCallsPerHour`. If
it fails, the first answer stands.

Conditions compare one reading with one number. A rule about a sequence, such as
"a spike that has already reversed", still needs its own implementation. Put the
policy in your agent's risk configuration, not in a tactic patch. The house
agents Leo, Mia, Carl and Sam use it for their whole entry rule; an agent
without `entryPredicates` is unchanged.

### Strategy prose (`character/guards.md`)

Machine caps and explicit entry predicates are enforced by code. Preferences
and conditions in `character/guards.md` are instructions to the model; the
filename and prompt label do not turn arbitrary prose into executable checks. The
resolver loads this file LAST, wraps it in a `HARD BEHAVIORAL GUARDS — never
violate these` header plus an explicit guards-win-conflicts rule, and places
it at the end of the strategy prose, immediately adjacent to the system
prompt's hard-caps section. Frontmatter is optional; only the body is
doctrine. Every character bundle ships one — fork it and REPLACE the content
with your own borders (see `pia-pump-fader` for the guard-sentence pattern
and an adherence scorecard that grades violations).

## Comparing compiled definitions (0.7.14 and later)

`inspect <path> --json` now includes `compiledDefinition`: the compiled spec,
exact merged strategy prose after local skills ablation, declared package/API/
indicator versions and a deterministic `definitionHash`. This complements the
source manifest: two identical source folders can run with different effective
prose, and hosted callers can supply a spec after their deployment overlays.
Source-file provenance remains in the source manifest; the definition hash
does not include the resolver's separate `proseParts` metadata.
The snapshot contains private strategy text; keep it with your experiment files.
It does not read credentials, account balances, positions or runtime state.

After reviewing that definition, prevent an accidental baseline change:

```sh
coinrithm-agent run my-agent --once --expect-definition sha256:YOUR_REVIEWED_HASH
```

A mismatch exits before any model/account call or state-file change. Use the
same skills-ablation setting for inspection and execution. `--live` still means
CoinRithm **paper** writes, and is off by default.

The hash binds the definition and declared versions, not a complete runtime.
Preserve the installed package archive/commit, environment policy, backend
revision, input evidence and actually served model separately. Equal hashes
do not prove identical data, routing, costs, binary contents or returns. The
snapshot transfers strategy inputs; it never turns paper positions or paper
PnL into real holdings, and no external broker adapter is supplied.

Engine consumers can use `buildAgentDefinitionSnapshot(actualSpec, mergedProse)`
from `@coinrithm/mcp-trading/engine` to freeze their actual compiled inputs. It
does not recompile a hosted spec or remove platform overrides. This feature
ships from package version 0.7.14; it is not present in 0.7.13.

## Bench (record and compare variants)

The bench answers "did my change make this agent better?" with a controlled
comparison instead of two different time windows. Every variant of an agent
(different settings, different strategy prose, or a different brain) decides
on the SAME recorded inputs, several times, next to built-in baselines.

```sh
# 1. Record inputs going forward: one cassette per cycle, every 5 minutes.
#    Needs only COINRITHM_API_KEY. Reads only: every write is refused, the
#    cycle runs dry-run, and no model is called.
coinrithm-agent record my-agent --out corpus/ --cycles 288 --every 5m

# 2. Compare variants on that corpus (each uses its own model key from the env).
coinrithm-agent bench --corpus corpus/   --variant a=my-agent --variant b=my-agent-floor-10   --repeats 3 --out report.json
```

What it does:

- `record` runs the production `runCycle` in dry-run through a recording
  transport and saves every read response (keyed by method, path and sorted
  query) as `corpus/<asOf>-<hash>.json`. The original PM observation also
  supplies the mechanical baselines; no separate market pass is needed.
  PM baseline readiness requires successful recorded PM positions/discovery
  reads, including a valid empty board. `asOf` is the end of all reads, so
  outcome scoring cannot start before input collection
  completes. A malformed corpus JSON file stops the run for explicit repair.
- `bench` replays each cassette through the same `runCycle` for every variant,
  `--repeats` times, starting each cycle from a fresh run state. It also runs
  baselines on every cassette: `baseline:skip` (never trades) and, for PM
  agents with recorded PM evidence, three mechanical PM strategies on the
  original recorded board (house agents' curated board; an originally
  mechanical agent's uncurated board):
  `baseline:market` (the market's own probability), `baseline:base-rate` (an
  uninformative 50%) and `baseline:random` (a seeded 20-80% forecast). A
  futures/spot-only agent gets `baseline:skip` only. Legacy readiness markers
  do not guarantee coverage: missing original-board reads remain reported
  as missing, never filled from a different query or counted as complete skips.
- The report (`coinrithm.bench.report.v1`) gives, per variant: decision mix,
  model failures and crashes, accepted and rejected actions with reject codes,
  repeat consistency, missing inputs and synthesized quotes. Per pair of
  variants: action-set overlap (Jaccard) and paired per-cassette differences
  with a seeded bootstrap 95% CI, for all cassettes and for a chronological
  70% tune / 30% holdout split. A `contentHash` makes the report reproducible:
  the same corpus, decisions and retained route provenance give the same hash.
  Routed providers retain up to two `routeAttempts` per cycle, including local
  deferrals, with response source, failure class, actions-string diagnostic and
  admission-reason categories. Error text, latency, prompts and model output
  are excluded. A nonstandard provider exceeding two entries is marked
  `routeAttemptsTruncated`. Missing provenance on legacy reports or providers
  without routing metadata is unknown; it does not establish that recovery was
  disabled. Admission categories do not identify whether the owner or key
  budget refused a call, and a deadline can prevent an attempt being recorded.
- A calibrated null check per variant (with 2 or more repeats): 200 seeded
  A/A comparisons built from the variant's own repeats report how often the
  95% CI test fires with no real difference. It should sit near 5%. One A/A
  comparison excluding 0 is not a broken bench; a rate far above 5% means the
  corpus is too small or noisy for its differences to be trusted.
- Optional outcome labels: `corpus/labels/<cassetteId>.json` with
  `{ "pm": { "<source>/<slug>/<outcomeId>": { "settled": 0 } }, "prices":
{ "BTC": [{ "t": 1791367500, "h": 1, "l": 1, "c": 1 }] } }` adds Brier
  (agent and market), return on stake, futures return on margin and labelled
  P&L. Without labels, opens are counted as unlabelled, never dropped. The
  bench does not fetch labels; `coinrithm-agent label --corpus <dir>` writes
  the `prices` part from candles published after each asOf (reads only,
  `COINRITHM_API_KEY`). It waits until the horizon (default 24 h) has
  elapsed and picks the finest bar size the cassette's age still allows
  (5-minute bars within a day, then 15-minute, hourly, 4-hourly). Existing
  PM and funding labels are kept, existing prices only with `--overwrite`.
  PM settlement comes from the public event read
  (`/api/prediction-markets/events/:source/:slug`): an outcome is labelled
  only when the platform's verdict is settlement-eligible with "settle" and
  the outcome has a provider won/lost result; any other state stays
  unlabelled. Missing labels are not zero profit: paired
  P&L excludes a cassette if either variant has any repeat with an unscored
  accepted action, missing input, or runtime error. Comparable and excluded
  cycle counts are reported; genuine complete no-action cycles count as zero.

Honest limits (also written into every report's `assumptions`):

- Quotes are synthesized, because a quote depends on the proposed action and
  cannot be recorded. PM quotes use the recorded discover probability plus the
  documented fee shape (`PM_SYNTHETIC_FEE_RATE_AT_MID`, about 1.8% at a 50%
  price); spread and slippage are not modelled, so PM costs are optimistic
  by an unmeasured amount. Futures and spot quotes use the recorded market price with a
  flat fee. Every synthesized quote is counted in the report.
- The synthesized PM quote does not apply the server's entry floor; the
  runner's validator rejects the same action as `pm_entry_below_floor` where
  production would report `quote_ineligible`.
- Inputs are recorded going forward only. The stored `decision_input_record`
  is partial by its own declaration and cannot be replayed; past decisions we
  never recorded in full are not reconstructed.
- A read a variant needs but the recording never made (another watchlist, a
  capability the recorded agent lacked) answers `not_recorded` and is reported
  as a missing input. Record with the widest variant.
- Model output is not deterministic. `--repeats` measures that noise; repeat
  consistency and the calibrated null show how much of a difference is noise.
- The per-cassette bootstrap assumes independent observations. Overlapping
  market windows can violate that assumption; the A/A check does not establish
  independence or future performance. Return/Brier metrics condition on the
  actions with labels and do not measure the whole strategy's profitability.
- Each replayed cycle starts from a fresh state, so the bench shows how a
  variant decides on a first look at a recorded market, not deep into a run.
- Futures outcomes are an OHLC walk model, not fills: entry at the
  synthesized quote, no entry latency, a bar touching both stop and target
  counts as the stop (and is counted), a missing bar gives `unlabelled_gap`,
  only bars that close by the horizon end are walked (a horizon off the bar
  grid stops at the last full bar before it, flagged `horizonFlooredToBar`),
  and funding is included only when the label file carries funding events.
- Cassettes hold your paper account's reads (never the API key). Keep a corpus
  as private as the account. Benching a corpus costs one model call per
  cassette, variant and repeat: use your own key, not a shared free pool.

## Embedding the engine

```ts
import {
  runCycle,
  loadState,
  saveState,
  type RunnerDeps,
} from "@coinrithm/mcp-trading/engine";
```

This is the supported engine entry point. The previous
`@coinrithm/mcp-trading/dist/agent/engine.js` import remains compatible.
The scheduler uses the same engine. Database hosts must persist state themselves
when they omit `stateFile`; the file-backed restart check does not establish
durability for an arbitrary external host.

From package version 0.7.17 the engine also exports `runPmPaperCycle`,
`readPmHousePolicies`, `selectPmHousePolicy` and `parseDecisionForContract`.
The hosted scheduler uses them only for explicitly enrolled PM paper v2 house
agents whose API key matches a configured house policy. The `coinrithm-agent`
CLI does not run that cycle, and every other agent keeps the existing decision
contract.

A host that must not change what a running agent is asked can pass
`promptV1: true` to `runCycle`: that agent keeps the prompt, answer format and
reads of version 0.7.21.

## Market boundaries (`universe`)

Instead of a fixed coin list, an agent can declare where it may look and let
the runner find candidates there every cycle:

```yaml
universe:
  rank: { min: 101, max: 300 } # market-cap rank band
  minVolume24hUsd: 1000000 # liquidity floor
  excludeStablecoins: true
  includeSectors: [defi, ai] # ids from GET /api/agent/universe/sectors
  excludeSectors: [meme]
  sort: abs_change_24h # gainers_24h | losers_24h | abs_change_24h | abs_change_1h | volume_24h | rank
  resolveTop: 6 # rows resolved into full watch entries (max 10)
```

The top rows become watch entries marked `discovered: true` and are tradable
for that cycle under every normal cap; the blocklist still wins. Nothing
outside the boundaries can be traded. That includes the coins on the agent's own
`risk.watchlist`: they are still read, but one with less volume than
`minVolume24hUsd` cannot be opened. Set the limits so that your own coins fit.

## Venues

The runner trades CoinRithm **spot, futures, and prediction markets** — declare
which an agent may use in `venues:`. Every venue is gated by the same caps:
`perTradeMarginMusd` is the per-trade size cap (futures margin / spot buy
notional / PM stake), opens are quote-gated (eligible + fresh), and a `pm_open`
may only target a market that **discovery surfaced this cycle** (no hallucinated
markets). Opt in to `risk.pmMinEntryProbabilityPct` (0..100 points) to make a
prediction-market price floor executable (package version 0.7.14 and later, and
hosted; **not included in npm 0.7.13**): the runner's preflight rejects a `pm_open` whose
chosen outcome trades below that market probability (`pm_entry_below_floor`,
fees not counted, fail-closed without a quoted probability), then sends the
configured floor with the quote and the open so the API re-checks it at
execution inside its locked open transaction and blocks the open with the
separate API reason `entry_below_floor` before any stake transfer or new
position (wallet provisioning and the rejection audit still run). Absent means
no floor. Three more optional PM dials are enforced the same way (preflight
only): `risk.pmMinEdgeGapPct` (forecast must beat the fee-inclusive cost by that
% of the room left to 100, and a forecast becomes mandatory),
`risk.pmMaxOpenPerEvent` (open bets per event, held plus this cycle),
`risk.pmMaxOpenPerCoinHorizon` (open bets on one coin whose events end within
24 h of each other, across events; unknown coin or end never blocks) and
`risk.pmMinMinutesToClose` (skip markets whose known close is too near). One
more PM setting shapes the list instead of checking the bet:
`risk.pmMaxDaysToClose` (1 to 365) lists only markets whose known close is
inside that many days, the two likeliest outcomes of each, the most traded
first. An agent that trades prediction markets only then also stops searching
by its first watchlist coin alone: it reads the 100 most traded open markets on
any topic and keeps those inside the horizon, without head-to-head games. An
agent that also trades coins keeps its coin search. The **hosted** scheduler (running this same agent spec for you,
managed) is built and available — see `packages/scheduler/` and its README for
the DB-driven, stateless, at-most-once-per-window runtime. This doc covers the
self-host path.

## Interpreting hosted PM forecasts

Hosted prediction-market forecasts are **market-aware**: the model sees current
market probabilities in the same request as the question and available context.
There is no separate price-blinded forecast pass. The prompt asks for the model's
own evidence-based probability of the backed outcome winning, without mechanically
echoing the price. An unavailable forecast stays omitted; it is never filled with
the market price. The existing 1–99 probability range and trade-edge checks still
apply.

Keep selected forecasts, executed paper trades and recorded abstentions separate.
A selected or traded cohort is not a forecast of every discovered outcome, and an
abstention without a probability cannot receive a forecast score. Compare scored
forecasts with their paired, recorded market probabilities for the same outcomes,
resolved cohort and reporting window; report the sample size and missing pairs.
That comparison measures performance on the reported cohort, not blinded model
skill or profitability. Paper returns and probability calibration are different
measures.

## Develop

```bash
cd packages/mcp-trading
npm install
npm run typecheck
npm test            # vitest, no network / no model / no live calls
npm run build
npm run smoke:agent # builds, then exercises the CLI with no keys (fails closed)
```
