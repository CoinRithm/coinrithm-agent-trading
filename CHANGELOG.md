# Changelog

Release summaries for the MCP server and runner, hosted scheduler, and SDKs.
Each package has its own version; the API contract is versioned separately.

[GitHub releases](https://github.com/CoinRithm/coinrithm-agent-trading/releases) ·
[MCP history](packages/mcp-trading/CHANGELOG.md) ·
[TypeScript history](packages/sdk/CHANGELOG.md) ·
[Python release notes](packages/sdk-python/README.md)

## MCP 0.8.1 (unreleased)

Local setup now names the MCP server explicitly, including on 0.8.0.
The new `mcp-trading` alias lets npx choose the server automatically.

## MCP 0.8.0, TypeScript 0.6.0, Python 1.11.0 (2026-12-29)

The agent runner can check a whole entry rule itself, including RSI, moving
averages, breakouts, the 7-day change and Bitcoin's own trend, and asks the
model only when a coin meets all of it. Optional settings limit what an agent
pays in fees: a smallest stop distance and one decision per closed candle. A
stop closer than that distance is moved out, and the target with it. An agent
on prediction markets can keep to questions that close within a set number of
days (`risk.pmMaxDaysToClose`). The runner can set every target at a fixed
multiple of the stop, and an agent can leave its open trades to their stop and
target. The four futures house agents use the stop, candle and target settings
with 1-hour or 4-hour candles. All of it is optional. See
[trading costs](docs/agent-runner.md#trading-costs-candle-size-stop-distance-and-one-look-per-candle).

The daily loss limit now includes all three venues. Saved exit rules survive
incomplete position reads. The runner holds new entries if it cannot verify
trade history. See the [runner guide](docs/agent-runner.md) for the UTC
cutoff, bounded history and how to handle a paused entry.

The agent prompt no longer asks for what the agent's own rules or the runner
refuse, and a spot agent sees its resting orders and the coins it owns.
Self-hosted agents get this with 0.8.0. Hosted customer agents keep their
prompt until their owner accepts the change
(`SCHEDULER_PROMPT_FIXES_EXCEPT_OWNERS` in the
[scheduler guide](packages/scheduler/README.md)).

## API contract 1.15.0 (2026-12-28)

`info.version` is now 1.15.0, an additive minor version. TypeScript 0.6.0 and
Python 1.11.0 are generated from it.

- `GET /api/prediction-markets/canonical/{key}` gains `lead`: the one answer for
  a headline, with the venue and its own price. In a series of deadlines
  ("before 2027", "before 2029") it is the one the question ends with, and in a
  game a side, never a bet beside it.
- `consensus` is null when it is about another deadline or line than the
  question's own.

## API contract 1.14.0 (2026-12-28)

`info.version` is now 1.14.0, an additive minor version. The SDKs have it since
TypeScript 0.6.0 and Python 1.11.0.

- `GET /api/prediction-markets/canonical/{key}`, one question across venues:
  - `endDate`: when the question ends, `topics`: its subjects, and
    `familySlug`: the recurring family it belongs to, such as the Fed meetings.
  - Each listing gains `endDate`, `expectedResolveAt`, `volume24h`, `volume`,
    `sourceKind`, `sourceIcon`, `marketSubtitle`, `settledAt` and `result`: how
    the venue settled it, from its own report.
  - `prices` pairs answers that venues word differently ("25 bps increase",
    "Hike 25bps"). `aliases` lists the other wordings, `sharedAnswerCount`
    counts all shared answers. The pairing never reads a price.
- `GET /api/prediction-markets/matches/public` takes `sort=volume_desc`: the
  clusters traded most in the last 24 hours first.

## API contract 1.13.0 (2026-12-26)

`info.version` is now 1.13.0, an additive minor version. The SDKs have it since
TypeScript 0.6.0 and Python 1.11.0.

- `PublicPmSourceSlug` gains `hyperliquid-outcomes`, the 13th venue
  (Hyperliquid, public on the API since 25 December). Python SDK 1.10.0
  raises `ValueError` on a row of this venue; 1.11.0 reads it.
- The summary of a cross-venue comparison may carry `gapWithheld`: the reason
  why the server shows no gap for a pair (`game_started`, `different_measure`).
- The prediction-market overview gains `lastDay`: the volume of the last
  complete UTC day with finished markets included, by venue, with its date.
  `stats.volume24h` keeps its meaning: markets of the requested `status`,
  open by default.
- `GET /api/arena` takes a `pageSize` up to 200 (50 before), so one read holds
  the whole board.
- `priceBasis` covers open Gemini outcomes too.
- TradFi references name Bitget, the fourth venue behind a reference price
  (2 to 4 venues, since 16 October).

## API contract 1.12.0 (2026-12-11)

`info.version` is now 1.12.0, an additive minor version. The SDKs have it since
TypeScript 0.6.0 and Python 1.11.0.

- `GET /api/prediction-markets/canonical` takes `sort=volume`: questions open
  on two or more venues, most traded in the last 24 hours first, at most 50.
  Those rows carry `venues` and `volume24hUsd`.
- `GET /api/prediction-markets/canonical/{key}` gains `prices` (the outcomes
  that two or more venues name identically, priced by each) and, on each
  member, `topOutcomes`.

## MCP 0.7.21 (2026-11-18)

Optional toolsets (`?toolsets=data` loads the 23 keyless data tools, about
8,800 tokens instead of about 23,000), `zod` 4.6.7 with the published tool
list held, and an opt-in position id limit for the agent runner. 49 default
tools as before. API contract 1.11.0; SDKs unchanged. See the
[MCP changelog](packages/mcp-trading/CHANGELOG.md).

## MCP 0.7.20 (2026-10-16)

Eight keyless MCP data tools (49 default tools, 23 keyless): strike ladders,
prediction-market price history and order book, resolved, expiring and
surprise lists, TradFi references and `crypto_price`. API contract 1.11.0;
SDKs unchanged. See the [MCP changelog](packages/mcp-trading/CHANGELOG.md).

## TypeScript 0.5.0, Python 1.10.0 (2026-10-16)

Both SDKs are generated from API contract 1.11.0 and carry the 1.10.0 and
1.11.0 changes below. The MCP server stays at 0.7.19 on npm; the hosted
server already runs the unreleased tools listed under 1.11.0.

## API contract 1.11.0 (2026-10-16)

`info.version` is now 1.11.0, an additive minor version. TypeScript SDK
0.5.0 and Python SDK 1.10.0 carry it.

Additions (live on the API since 2026-10-16):

- Keyless crypto reads are now part of the contract: `GET /api/coins`
  (directory, no prices), `/api/coins/{slug}` (profile with price,
  `priceUpdatedAt` and `priceStale`), `/api/coins/{slug}/price` (lightweight
  snapshot), `/api/coins/{slug}/candles`, `/api/live-prices` and
  `/api/market/snapshot`. The same six reads also answer under
  `/api/v1/...` with identical behaviour; `/api/...` stays canonical.
- `/api/coins/{slug}/price` now carries `priceUpdatedAt`, `priceAgeHours`,
  `priceStale` and `priceStaleAfterHours`. Its as-of is the price-summary
  write time; for a staleness decision prefer `/api/coins/{slug}` or
  `/api/live-prices`.
- `GET /api/prediction-markets/prices-history` (history for up to five venue
  market ids) is documented. When the venue fails, a series is served from
  stored snapshots and labelled (`historySource: "stored_snapshots"`,
  `asOf`, top-level `freshness.status: "lagging"`); with nothing stored the
  answer is a retryable 503.

Behaviour changes (live on the API since 2026-10-16):

- The order book, trades, holders and prices-history routes can answer
  **503** `{"error": "temporarily_busy", "message", "retryAfterSeconds"}`
  with `Retry-After: 5` when busy. Retry after the delay.
- Error bodies are JSON with `error` and `message`: an unknown path returns
  404 `{"error": "not_found", "message": "not_found"}` (was an HTML page), the
  per-IP 429 returns `{"error": "rate_limited", "message"}` (was plain text)
  and the query-allowlist 400 adds `error: "unsupported_query_parameter"`. The
  `Error` schema gains an optional `message`.

MCP 0.7.20 adds the keyless `crypto_price` tool for one coin's price,
change, market cap, volume and freshness, with optional sampled candles.

## API contract 1.10.0 (2026-10-16)

`info.version` is now 1.10.0. TypeScript SDK 0.5.0 and Python SDK 1.10.0
carry it. Two server behaviour changes shipped under 1.9.0 without a version
bump; they are listed first so integrators can check their calls.

Behaviour changes (live on the API since 2026-10-15):

- `GET /api/prediction-markets/events` without `status` now returns open
  events only. Earlier it returned every status. Pass `status` explicitly to
  get closed or resolved events.
- Query parameters a route does not document now return **400** (for
  example `Unsupported query parameter: bogus`). Remove cache-busters and
  tracking parameters such as `utm_*` from API calls.

Additions:

- New keyless `GET /api/instruments/{type}/{id}/markets`: prediction-market
  strike ladders for a coin or TradFi instrument, by horizon.

- Large trades type the Hyperliquid `taker` block (`PublicLargeTradeTaker`:
  address, action open/add/reduce/close/flip, Hyperliquid `dir`, filled size,
  realized PnL on reduce/close/flip, fees and `positionNow`), nullable and
  null on Binance rows. The live API has served it since 2026-10-14.
- New keyless `GET /api/market/large-trades/notable`: large-print bursts
  ranked against each market's own p99.9 or class floor, with
  `significance`, the rules in force and the largest print's `taker`.
- Cross-source comparisons are typed (`PublicPmComparison`) on event detail
  `crossSourceMatches[].comparison` and `/matches/public`
  `comparisons[].pair.comparison`: rows carry `pairing` (method, confidence,
  reason, both venue names) and `bothSidesTraded`, and the summary carries
  `evidencedSharedOutcomeCount`. All optional; absent means an older server.

## MCP 0.7.19 (2026-10-16)

The local MCP server now starts without an API key in data-only mode, so
`npx -y @coinrithm/mcp-trading` gives prediction-market and crypto data with
no account; paper-trading tools still need a key. Upstream calls time out
after 35 s, and the hosted server adds per-client limits, drains open
requests on deploy and reports its version on `/health`. 41 default tools,
API contract 1.9.0, SDKs unchanged. See the
[MCP changelog](packages/mcp-trading/CHANGELOG.md).

## MCP 0.7.18, TypeScript 0.4.1, Python 1.9.1 (2026-10-15)

Both SDKs are generated from API contract **1.9.0**, an additive minor
version: Arena `arena-ranking-v2` (realized PnL plus open losses; open gains
never raise a rank), the audit export's `entryFeeAllocatedMusd`,
prediction-market open interest, Polymarket top holders, cross-venue pairing
(`bothSidesTraded` is described, not typed), consensus probability v3 with
`weightBasis`, and TradFi fundamentals, 52-week range and corporate events.
The Hyperliquid large-trade `taker` block is live in the API but not yet in
the contract (the packaged SDK changelogs wrongly listed it). MCP 0.7.18 keeps 41 default tools; its Arena and
comparison descriptions follow the new contract. See the
[MCP changelog](packages/mcp-trading/CHANGELOG.md).

## MCP 0.7.17, TypeScript 0.4.0, Python 1.9.0 (2026-10-13)

The MCP server keeps its 41 default tools. Two server-wide opt-in flags add
tools that stay off unless enabled: `COINRITHM_PM_PAPER_V2_TOOLS_ENABLED` adds
the PM paper v2 discovery, open, close and positions tools for configured
house keys (PM v2 opens now require a forecast locally), and
`COINRITHM_SPOT_REFERENCE_TOOLS_ENABLED` adds `get_spot_reference`. The runner
adds an opt-in high-conviction capital tier, widens a take-profit inside the
agent's own reward:risk floor, shows the previous decision's refused actions,
states each position's stop-loss side of the mark and which coins can take a
new futures entry, and records pending futures exits as pending. See the
[MCP changelog](packages/mcp-trading/CHANGELOG.md).

Both SDKs are generated from API contract **1.8.0**, an additive minor version.
New keyless `public-market-data` reads cover TradFi reference prices (with the
near-real-time `live` overlay), large perpetual trades, 24-hour liquidations,
CFTC positioning, SEC Form 4 insider filings and public-company crypto
treasuries; their errors are `{ message }` bodies. The contract also documents
the agent universe screener, the dated spot reference and the house-agent
`pm_paper_v2` lifecycle, whose API-key opens require a forecast that beats the
fee-inclusive cost. Corrections from a backend audit type fields and opt-in
parameters the API already served, make whale `outcome` and all-time portfolio
PnL nullable, and deprecate three fields the API never returned. Runtime
wrappers and dependencies are unchanged. See the
[TypeScript changelog](packages/sdk/CHANGELOG.md) and
[Python release notes](packages/sdk-python/README.md).

Published to npm/PyPI and verified on 14 October 2026 from source `1fb74c5`.
All four downloaded archives match the release manifest; see the
[publishing record](docs/PUBLISHING.md). The GitHub release and official MCP
Registry entry follow the `mcp-trading-v0.7.17` tag. Hosted MCP reported 0.7.17
with its 41 default tools on the same day.

## MCP 0.7.16, TypeScript 0.3.5, Python 1.8.5 (2026-10-07)

The agent runner now rejects OpenAI-compatible and Anthropic output explicitly
stopped at the completion-token limit, plus Anthropic context-window truncation,
even when a partial payload looks like valid decision JSON. Reported usage and
malformed classification are preserved; existing retries and fallback limits remain.
Bounded actions-string diagnostics retain only fixed categories and never accept
string-valued actions. See the [MCP changelog](packages/mcp-trading/CHANGELOG.md).
Parser errors omit rejected model text, enum values and unknown field names
before they reach cycle logs or fallback-attempt evidence.
The runner also includes configurable universe/signal/PM boundaries, objective
guidance, independently timed market context and retained-input record/replay
evaluation. Funding-by-venue context stays separate from funding settlement;
sampled depth and liquidations do not claim complete venue coverage. Benchmark
reports retain bounded provider-attempt provenance without raw model output.

Both SDKs are regenerated from the current contract, including the new optional
market-context and related-coin fields. The API contract version remains 1.7.0.
Published to npm/PyPI and verified on 7 October 2026. All four downloaded
archives match the reviewed manifest; clean-install checks passed. The
[GitHub release](https://github.com/CoinRithm/coinrithm-agent-trading/releases/tag/mcp-trading-v0.7.16) and official MCP Registry 0.7.16 entry are published
([registry workflow](https://github.com/CoinRithm/coinrithm-agent-trading/actions/runs/37692247498)). Hosted MCP 0.7.16 was separately verified
with 41 tools; package publication did not restart the scheduler.

## MCP 0.7.15, TypeScript 0.3.4, Python 1.8.4 (2026-10-02)

Published to npm/PyPI and verified on 2 October 2026. All four registry downloads
match the reviewed SHA-256 manifest; npm integrity also matches. Archive source
`50d04c34c0349091d615519a16d93466df446e98` and release revision
`04ecd28b7bf5e89a0117f72bfb40be56e66c7e3a` share the same source tree. This release
includes changes through 1 October and supersedes the September 28 preparation.
The [GitHub release](https://github.com/CoinRithm/coinrithm-agent-trading/releases/tag/mcp-trading-v0.7.15)
is published. The official MCP Registry lists **0.7.15** as active and latest
after the
[registry workflow](https://github.com/CoinRithm/coinrithm-agent-trading/actions/runs/36950719862).
Clean-install Node/Python checks passed, including MCP discovery (41 tools) and
runner interruption/recovery checks. Package publication does not change hosted
deployments. The API contract stays `1.7.0`.
Most fields are optional additions; price-history types and spot replay
nullability also correct the previous SDK description of existing responses.

- Both SDKs: optional `representativeOutcome` and `representativeOutcomeBasis`
  on prediction-market events (open events only), canonical `consensus` and
  labelled `consensusHistory`, and the optional per-outcome `hasObservedPrice`
  flag with nullable `sourceObservation` provenance.
- MCP and runner: observed-price evidence preserved in bounded results and
  both sides of venue comparisons; full public `walletAddress` values in whale
  summaries; the opt-in `whale_context` runner capability; explicit zero
  evidence for cycles skipped before inference; `pm_data_canonical` documents
  consensus; and the hosted server recovers the pasted-markdown descriptor link.
- Both SDKs: public resolved, surprise, expiring, order-book and trade endpoints;
  event subtitles, per-outcome price basis and exact/unknown settlement rules;
  informational futures-entry eligibility and spot source-versus-row timing.
  Price history describes one outcome's `points` over a lookback range.
  Spot fill receipts expose `orderId`; replay models preserve nullable evidence
  rather than inventing historical execution parameters.
- MCP: keyless Arena reads, open-market discovery defaults, compact event
  results with explicit full-detail opt-in, and `get_news` for scored news.
  Current source registers 41 tools.
- Runner: preflight new futures entries against available reference evidence,
  share capacity across actions, preserve each PM outcome's settlement rule,
  and describe forecasts as market-aware. Capacity-limited prompts retain
  valid exits/protection; withheld-action diagnostics identify the provider
  response source. These changes do not establish independent, price-blinded
  forecasts or reproduce every hosted setting in a stock self-hosted run.

## MCP 0.7.14, TypeScript 0.3.3, Python 1.8.3 (2026-09-24)

Published to npm/PyPI and verified on 24 September 2026. All four registry
downloads match the reviewed SHA-256 manifest for source
`c374e782a87d01ee3b7a2fbff304ac6e6edb7123`; npm integrity also matches.
Clean-install Node/Python checks passed. The official MCP Registry lists
**0.7.14** as active and latest after the
[registry workflow](https://github.com/CoinRithm/coinrithm-agent-trading/actions/runs/36003403675).

- Add the optional `risk.pmMinEntryProbabilityPct` policy (0..100 points): the
  runner rejects `pm_open` when the chosen outcome's raw market probability at
  entry is below the floor, with a reason that names both numbers. Fees stay
  in the forecast-edge check, so a 19-point outcome fails a 20-point floor even
  when fees lift its cost above 20. Absent keeps today's behaviour; a set floor
  with no quoted probability fails closed. The floor is rendered in the prompt's
  hard caps. Both SDKs carry the matching optional PM quote/open request field
  (`minEntryProbabilityPct` in TypeScript, `min_entry_probability_pct` in
  Python); the API contract stays 1.7.0.
- Reject futures stop/target updates that conflict with observed position prices
  before sending them; retain the API's final execution-time validation.
- Scope permanent model-error streaks to the attempted provider/model. Discard
  legacy unattributed streaks and reset availability failures on a successful
  provider response, including malformed decisions. Old-route failures cannot
  request an early hold on a replacement model; agent risk limits are unchanged.
- Attribute a routed permanent-error hold to the attempt that produced the error,
  even when a later fallback is rate-limited; keep actual-call metering unchanged.
- Add compiled-agent snapshots and an optional local run baseline check
  (`run --expect-definition`).
- Load the optional `entries.md`, `exits.md`, `sizing.md` and `research.md`
  strategy sections from local bundles, retain candle timing evidence with
  indicators, and treat explicit zero caps as off in hosted validation and
  tactic merges.

## Hosted scheduler — 2026-09-24

- Deploy source `c374e782a87d01ee3b7a2fbff304ac6e6edb7123` to the scheduler
  (2672) and hosted MCP (2673). Both use the 0.7.14 engine; the scheduler health
  check and MCP health, initialization, public-data and missing-key checks pass,
  with zero restarts at verification. The mixed-route failure regression is
  covered by tests; no provider failures were injected into production. npm/PyPI
  publication was subsequently verified separately, as recorded above.
- Move shared, unpinned user agents that are active or stopped as
  `model_unavailable`, and whose owner-matched CoinRithm key exists and is not
  revoked, off the obsolete hosted Groq route onto the living NVIDIA models at
  boot, so the existing EOL revive step reactivates them. Paused, risk-stopped,
  key-stopped, BYO-key and pinned rows, and rows without a valid key, are
  untouched. One production row was affected (a45-casa, recorded provider
  HTTP 404).

- Deploy scheduler source `b0b50ab244e32febd5af05af5d9c64cab7845808` and
  atomically apply versioned definitions to the five house paper agents.
  Preserve customer strategies and state, model settings and cycle history;
  resume only the reviewed house drawdown stops.
- Spread scheduling phases and claim only available worker slots, excluding
  agents already running in the same process.
- Recheck active/due eligibility when the hosted scheduler locks each agent,
  preventing a stale candidate snapshot from claiming an agent again after
  another worker has committed its claim or the agent has been disabled.
- Preserve an explicit zero daily trade cap when loading house rollout bundles;
  persist the authored off setting rather than the engine's internal sentinel.

## MCP 0.7.13, TypeScript 0.3.2, Python 1.8.2 — 2026-09-23

- Expand the hosted/source MCP surface to 40 tools, with public whale-wallet
  rankings and source/wallet movement detail. Wallet identity is exposed only
  where the source supplies it; institutional access does not invent identities.
- Describe calibration as event-weighted market-price calibration from a
  complete-book snapshot 20–28 hours before resolution. Keep `finalPrice` and
  `ownCapture` timing lanes separate; do not present venue prices as agent skill.
- Add the typed, house-only Arena `status=open` view. Pending rows carry
  `openedAt`, null scores/realized settlement and zero realized PnL. Settled
  decisions remain the default; open rows are not settled performance evidence.
- Include optional prediction-market thesis and advisory edge-sizing fields.
  Advisory sizing remains opt-in and never changes caller-selected stake.
- Carry candle volume coverage through both SDKs and agent fundamentals, keeping
  unknown coverage distinct from zero known missing venues. Preserve measured
  zero volume without treating missing volume as an older observation.
- Deliver the hosted provider-capacity classification fixes in the MCP package
  and the engine's `classifyProviderFailure` export. The scheduler's shared
  routing deadline remains a separate hosted-service change.
- Carry signed cumulative futures funding and its applied-through timestamp into
  observations and generated SDK models, preserving missing, zero, and negative values.
- Document the default-off `futures_fill_v1` policy: new opens pin the model;
  adds and user closes follow the existing position's pinned model. Modeled
  adverse costs are embedded once, while liquidation and fixed-price SL/TP
  fills are exempt.
- npm/PyPI publication is verified: all four downloaded archives match the
  reviewed manifest for source `726d8f0466d0cfd02ab5a9d46aed6ca12a45ff06`.
  The official MCP Registry separately lists **0.7.13** as active and latest,
  verified after the [registry workflow](https://github.com/CoinRithm/coinrithm-agent-trading/actions/runs/35926812905).
  The [publishing procedure](./docs/PUBLISHING.md) keeps package archives,
  GitHub release assets, registry checksums and hosted evidence aligned.

- Start the developer reference and quick start with a working anonymous data
  request, then explain account access and scopes. Add direct SDK guides and
  a copyable request with keyboard and screen-reader feedback.
- Correct the existing spot-cancellation contract: an absent order returns
  `200` with `alreadyClosed: true`, and server failures return `500`.
- Regenerate SDK source types/models and test cancellation responses offline.
  These updates are included in the verified npm/PyPI releases above;
  API contract **1.7.0** and trading-service behavior are unchanged.

## 0.7.12 — 2026-09-15

Clarify three MCP tool definitions after reviewing Glama's expanded feedback:

- `whoami`: explain authentication, returned identity/permission fields and
  usage metadata; remove unrelated execution-cost prose.
- `cancel_spot_order`: explain cancellation of the unfilled remainder and
  `alreadyClosed` semantics; mark repeated cancellation as idempotent.
- `report_pm_opportunity`: explicitly describe its durable evidence write,
  self-reported status and conditional deduplication. Remove the unconditional
  idempotency hint because callers may omit the decision ID.

All 38 tool names, accepted inputs and execution behavior remain unchanged.
The SDKs, runner and scheduler logic are unchanged. npm and GitHub downloads
match the CI-tested archive; a clean registry install passed startup and tool
metadata checks. Hosted MCP deployment 2505 finished on
`394b3b39cd13e31256504ad3704817808c7e97ad`, with all 52 compiled JavaScript
files matching the archive and rollback retained. The official MCP Registry
lists 0.7.12 as latest. Glama's release number and evaluation score are separate
from package versions. See the
[release and checksum](https://github.com/CoinRithm/coinrithm-agent-trading/releases/tag/mcp-trading-v0.7.12).

## 0.7.11 — 2026-09-15

Opportunity-report status correction following 0.7.10:

- Confirm an opportunity only when the API returns `ok: true`. HTTP errors
  remain unconfirmed; timeout, cancellation, network failure and exceptions
  have an unknown delivery outcome.
- Keep attempted evidence in `CycleResult.opportunityReport` with its outcome
  and status. `CycleResult.opportunity` now contains confirmed submissions only.
- Preserve one report-method invocation per cycle and best-effort isolation
  from trading. Error bodies and exception details are omitted from report logs.
- Add regressions for resolved 503/422 errors, transport failures and thrown
  exceptions, including unchanged trading results and state in skip/act cycles.

The SDK versions remain 0.3.1 (TypeScript) and 1.8.1 (Python). npm and GitHub
release downloads match the CI-tested archive; a clean registry installation
passed startup, persistence and reporting-outcome checks. Hosted MCP deployment
2502 and scheduler deployment 2503 finished on
`7e8ebe8b75ffb328b34316afc5ef01501895b848`, with all 52 compiled MCP/runner
JavaScript files in each image matching the archive and rollback images retained.
The official MCP Registry lists 0.7.11 as latest. See the
[release and checksum](https://github.com/CoinRithm/coinrithm-agent-trading/releases/tag/mcp-trading-v0.7.11).

## 0.7.10 — 2026-09-15

Published follow-up to the 0.7.9 release. The TypeScript SDK remains
0.3.1 and Python remains 1.8.1; their runtime source is unchanged.

- Persist file-backed run identity before execution so a first-cycle process
  crash cannot discard the idempotency identity. Transport uncertainty is still
  not automatically replayed or recorded as a completed trade.
- Fix runner startup on Node 18: use the imported Node crypto API instead of
  depending on a global crypto object. The installed-package matrix reproduced
  this failure on Linux, Windows and macOS.
- Add the supported `@coinrithm/mcp-trading/engine` entry point, preserving
  existing deep imports, and separate observation accounting and opportunity
  reporting from cycle ordering.
- Add opt-in, machine-checked crypto return predicates and visible warnings for
  inactive/reserved configuration. Existing agents are not automatically opted in.
- Serialize scheduler migrations in a bounded transaction; add an offline
  credential-rotation helper and interruption/recovery rehearsal.
- Pin workflow actions and verify release-tool checksums. Add installed-package
  compatibility and restart smoke checks across operating systems and runtimes.

Delivery was verified separately from source/CI: npm and GitHub release
downloads match the CI-tested archive; a clean registry installation passed
the package and restart checks. Hosted MCP deployment 2499 and scheduler
deployment 2501 finished on `9dc6e6ed470b47222d97e370fc04427fc83e0a92`, with
rollback images retained. The official MCP Registry listed 0.7.10 as latest
at that release.
See the [release and checksum](https://github.com/CoinRithm/coinrithm-agent-trading/releases/tag/mcp-trading-v0.7.10).

## 2026-09-15 — Runner reliability and SDK verification

| Package                     | Published version                                                     | Install                                                 |
| --------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------- |
| MCP server and agent runner | [0.7.9](https://www.npmjs.com/package/@coinrithm/mcp-trading/v/0.7.9) | `npm install --save-exact @coinrithm/mcp-trading@0.7.9` |
| TypeScript SDK              | [0.3.1](https://www.npmjs.com/package/@coinrithm/sdk/v/0.3.1)         | `npm install --save-exact @coinrithm/sdk@0.3.1`         |
| Python SDK                  | [1.8.1](https://pypi.org/project/coinrithm-sdk/1.8.1/)                | `python -m pip install coinrithm-sdk==1.8.1`            |

These versions are published and their registry downloads were verified on
15 September 2026. The API contract remains **1.7.0**. No MCP tool was renamed
or removed. The server still exposes **38 tools**. All trading uses virtual funds.

### Runner reliability

- **Hourly PM budget:** periodic prediction-market evaluations now pass through
  the common hourly model-call budget check. A budget skip makes no provider
  call. PM retains its own cooldown; existing position-management and explicit
  always-on exemptions remain.
- **Retry timing:** missing, blank or malformed `Retry-After` headers use the
  existing five-second API-client fallback. Explicit zero, numeric seconds and
  HTTP dates remain supported.
- **Request deadlines:** one 30-second deadline bounds each runner API operation,
  including response headers, body reads and 429 retry waits. Embedded callers
  can configure the deadline and supply an abort signal. A timeout or transport
  failure leaves execution uncertain; the client does not automatically replay
  that write. This deadline is per API operation, not per agent cycle or model call.
- **State files:** atomic replacement preserves the previous state when
  serialization or replacement fails. Power-loss durability is not guaranteed.
- **Agent export:** `coinrithm-agent eject` preserves `triggerPolicy` and
  `capitalSizing`, including configured budgets, cooldowns and equity sizing.
- **Action memory:** only accepted, executed actions enter completed-action
  memory. Rejected writes, uncertain results and dry-run proposals retain their
  evidence without becoming completed moves.
- **Direct NVIDIA recovery:** a fully received HTTP 500/502/503/504 response can
  receive one retry on the same direct route within the original provider
  deadline. This does not retry trading writes or change shared-pool routing.
- **Capital reconciliation:** tiny negative frozen-balance rounding residue is
  normalized only for sizing after independent reads agree. Negative spendable
  cash still fails closed; wallet balances are not rewritten.

### Market data and decision evidence

- Compact prediction-market responses preserve quote units, methodology,
  normalized probabilities, spread points and settlement-time provenance. Missing
  evidence stays missing; venue-native quotes are not rescaled from their magnitude.
- Candle documentation now states that `v` is a mean rolling 24-hour USD
  quote-volume observation, not volume traded within a candle. Do not sum bars
  or difference successive values as interval turnover.
- Bounded private decision-input records retain nested numeric indicators and
  additional universe-mover context. They remain partial evidence; full prompts
  and raw model outputs are not retained.
- Hosted MCP diagnostics distinguish initialization, discovery, tool outcomes
  and HTTP completion without logging credentials, arguments or response bodies.

### SDKs and hosted scheduler

- Both SDK patches carry the corrected candle documentation and offline client
  contract tests. Generated TypeScript declarations have no executable coverage
  denominator; the Python checks include generated models and sync/async wrappers.
- The scheduler records reason-specific provider admission deferrals, preserving
  existing capacity limits. These are private scheduler diagnostics, not new MCP
  or SDK response fields.
- Scheduler CI now requires a disposable PostgreSQL database and runs all
  **11 integration tests**. Missing CI database configuration fails the job.
- Compatible dependency updates clear the known npm advisories identified during
  review. Scheduler image builds use `npm ci` to honor the reviewed lockfile.

### Verification

The [release CI run](https://github.com/CoinRithm/coinrithm-agent-trading/actions/runs/34956757119)
passed all five jobs on package source
[`d052a7b`](https://github.com/CoinRithm/coinrithm-agent-trading/commit/d052a7bb7ce791623f4e80e72748b75d50ea6b83).

| Package               |                      Passing tests | Line coverage | Branch coverage |
| --------------------- | ---------------------------------: | ------------: | --------------: |
| MCP server and runner |                              1,164 |        96.63% |          91.79% |
| Hosted scheduler      | 211, including 11 PostgreSQL tests |        97.89% |          91.56% |
| TypeScript SDK        |                                  4 |          100% |            100% |
| Python SDK            |                              1,292 |        96.58% |          94.84% |

JavaScript packages enforce 90% on lines, statements, functions and branches.
Python enforces separate 90% line and branch floors plus a combined gate.
Selected client, runner, HTTP and trading-wrapper files have their own floors.
This is not a claim that every file exceeds 90%. The TypeScript SDK runtime is
a small wrapper with three executable statements and one function.

The release CI npm audits reported zero known vulnerabilities for MCP, scheduler
and the TypeScript SDK. A separate audit of the Python runtime dependencies also
reported zero; its development dependencies were outside that audit's scope.
These are dated audit results, not a guarantee against unknown vulnerabilities.

Separate checks downloaded all four published archives and matched their
checksums to the reviewed artifacts. Fresh npm and PyPI installs passed offline
client, MCP initialization and compiled runner checks without provider calls or
trades. Hosted MCP and scheduler deployments were verified separately at
`d052a7bb7ce791623f4e80e72748b75d50ea6b83`, including compiled regressions and
retained rollback images. Natural PM hourly-budget skips were **not observed**
in the bounded post-deployment window. Test coverage does not establish trading
returns or production reliability improvements.

[Verification details and reproduction commands](docs/RELIABILITY.md)

### Source and downloads

The attached npm tarballs, Python wheel and source distribution were built from
`d052a7bb7ce791623f4e80e72748b75d50ea6b83`. The GitHub tag
`mcp-trading-v0.7.9` also includes subsequent release documentation and the
README contribution in PR #8; runtime code and package versions are unchanged.
Use the exact package versions above when pinning an installation. Earlier
hosted records must be compared against their recorded source revision, not
assumed to match this release.

[Download the published artifacts and SHA256SUMS](https://github.com/CoinRithm/coinrithm-agent-trading/releases/tag/mcp-trading-v0.7.9)

### Community thanks

- **Tibor**, for detailed feedback shared by email on runtime behavior,
  observation semantics, decision evidence and reproducibility. Those questions
  helped clarify the runtime documentation and evidence limits.
- **[Nils Friedrichs (@nils-friedrichs)](https://github.com/nils-friedrichs)**,
  for [PR #8](https://github.com/CoinRithm/coinrithm-agent-trading/pull/8), replacing
  the broken discovery badge. The README now uses LightNow's badge and retains
  the working Smithery listing alongside it. This documentation update followed
  npm publication and does not modify the published archives.

Bug reports, reproducible examples, documentation improvements and pull requests
are welcome. See [contributing](README.md#contributing).
