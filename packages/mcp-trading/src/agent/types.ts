// Core types for the CoinRithm public agent runner.
//
// An "agent" is a single SKILL.md: machine-read frontmatter (the AgentSpec
// types here) plus a plain-language strategy body. The runner reads the spec,
// wakes on cadence, asks a model for proposed actions, validates them against
// these caps, and acts via the CoinRithm paper API. Nothing here touches real
// money.

import type { FuturesEntryEligibility } from "./futuresEligibility.js";
import { IndicatorSet } from "./indicators.js";
import type { DecisionInputRecord } from "./decisionReceipt.js";
import type { DecideRouteAttempt } from "./providers.js";

export const SPEC_VERSION = "coinrithm.agent.v1";

export type Venue = "spot" | "futures" | "pm";
export const VENUES: readonly Venue[] = ["spot", "futures", "pm"];

// The runner's live action vocabulary — the capability set the drift guard
// checks authored prose against. MUST mirror the ProposedAction union below and
// the zod schema in decision.ts. A test ("ACTION_TYPES stays in lockstep with
// the decision schema", capabilityGuard.test.ts) derives the literal set from
// decision.ts's actionSchema and asserts equality, so the two cannot drift.
export const ACTION_TYPES = [
  "futures_open",
  "futures_close",
  "futures_set_sltp",
  "spot_order",
  "spot_cancel",
  "pm_open",
] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

export type ProviderName =
  | "anthropic"
  | "openai"
  | "groq"
  | "nvidia"
  | "gemini"
  | "openai-compatible"
  // A NON-LLM, deterministic decision path used by the mechanical BENCHMARK
  // baseline agents (market-implied / base-rate / random). No model is called;
  // the runner computes the decision from the observation via a strategy key
  // carried in model.name. Zero inference cost, fully reproducible. See
  // mechanical.ts. selectProvider returns a stub that never issues a network
  // call, and runCycle short-circuits before the provider is ever asked.
  | "mechanical";
export const PROVIDERS: readonly ProviderName[] = [
  "anthropic",
  "openai",
  "groq",
  "nvidia",
  "gemini",
  "openai-compatible",
  "mechanical",
];

// ───────────────────────── Skill frontmatter (the spec) ─────────────────────

export interface ModelConfig {
  provider: ProviderName;
  name: string;
  // Optional base-URL override for OpenAI-compatible gateways.
  baseUrl?: string;
}

export interface TriggerConfig {
  cadence: string; // "15m" | "1h" | "4h" ... parsed via parseCadenceMs
  timezone?: string;
}

// Slice-2 preflight-gate policy: when does a cycle SPEND an LLM call? The gate
// reads this (DEFAULT_TRIGGER_POLICY applied when the OKF omits it). This is OKF
// INTENT — the platform deployment overlay may tighten it server-side later, and
// the gate never lets it widen a hard cap (caps live in the runner).
export interface TriggerPolicy {
  mode: "event_driven" | "always"; // 'always' = call every cycle (legacy behaviour)
  skipLlmWhenNoTrigger: boolean; // no trigger -> cheap heartbeat, no LLM call
  alwaysManageOpenPositions: boolean; // an open position always fires the gate
  maxLlmCallsPerHour: number; // 0 = unlimited (entry triggers only; positions exempt)
  debounceMinutes: number; // 0 = off; suppress an identical entry-trigger set
  // On a quiet PRICE tape (no price setup, no open position) the gate would skip
  // forever — but PM markets carry tradeable edge regardless of crypto price. So
  // wake the agent periodically to evaluate PM, at most once per this many minutes.
  // 0 = off.
  pmEvalCooldownMinutes: number;
  // Opt-in (2026-12-27, candleLooks.ts): the model judges each coin once per
  // closed candle (spec.data.indicatorRange) instead of every cycle, for new
  // entries and for routine reviews of a held position. Stops, targets and
  // stated exits keep running every cycle. Absent = every cycle (unchanged).
  oncePerCandle?: boolean;
}
export const DEFAULT_TRIGGER_POLICY: TriggerPolicy = {
  mode: "event_driven",
  skipLlmWhenNoTrigger: true,
  alwaysManageOpenPositions: true,
  maxLlmCallsPerHour: 0,
  debounceMinutes: 0,
  pmEvalCooldownMinutes: 10,
};

export interface RiskConfig {
  entryPredicates?: import("./entryPredicates.js").EntryPredicate[];
  maxLeverage: number;
  perTradeMarginMusd: number;
  maxConcurrentPositions: number;
  requireStopLoss: boolean;
  // Allow-list of tradable symbols (uppercase). The runtime gate is
  // WATCH-membership: the validator accepts a symbol that is in this list OR
  // was promoted into observation.watch by the `universe_scan` capability this
  // cycle (marked `discovered: true`) — blocklist wins over both. Without
  // universe_scan this list IS the whole tradable set. PM markets come from
  // discovery, so they are not gated by this.
  watchlist: string[];
  // Optional deny-list (uppercase): an open on a symbol here is rejected even if
  // it is also on the watchlist (deny wins). Empty/omitted = nothing blocked.
  blocklist?: string[];
  // Optional HARD side restriction (2026-08-24). Born from a live incident: a
  // short-only fade strategy expressed ONLY in prose opened two momentum LONGS
  // when the decide prompt's flagged-setups pressure ("act on the strongest
  // one") outweighed the prose. A strategy's direction is a cap, not a
  // suggestion — the validator rejects a violating open before any API write:
  //   short_only  -> futures_open must be side "short"; spot buys are long
  //                  exposure and are rejected too (spot sells still allowed —
  //                  reducing a holding is not a directional bet)
  //   long_only   -> futures_open must be side "long"
  // Omitted = both directions allowed (every agent before this field existed).
  direction?: "long_only" | "short_only";
  // Opt-in (2026-12-27, openTradeRule.ts): a futures trade that has both a stop
  // and a target is left alone. Only those two, or 30 days, close it:
  // futures_close and futures_set_sltp on it are refused, a level or a shorter
  // time stop in its thesis is dropped, and it no longer wakes the model. The two-year test behind the stop floor
  // assumes exactly this; pulling the stop to entry or trailing it earned less
  // in all four house styles. Absent = the model may manage it (unchanged).
  holdToStopOrTarget?: boolean;
  // Optional HARD floor for the distance between price and stop of a
  // futures_open, in percent of the price (2026-12-27). Fees are a fixed share
  // of the position, so a stop 0.2% away hands half of the risk to fees. Two
  // years of prices, 30 coins, 512 rule sets, all costs in: all 96 sets with
  // an average stop inside 1% clearly lost, 87 of 92 at 1-2%, 45 of 324 beyond.
  // The live paper book of 71 agents shows the same. A closer stop is refused,
  // never widened: the model picks another level or skips. An add carries no
  // stop and is not checked. Absent = no floor (unchanged behaviour).
  minStopDistancePct?: number;
  // The same floor in candle ranges (2026-12-27): a multiple of the coin's own
  // atr14 on the agent's candles. 2% is wide for Bitcoin and tight for a small
  // coin; a multiple of atr14 leaves both the same room. With both settings the
  // wider floor counts. A coin without atr14 takes no new futures entry.
  // The floor also covers the thesis: a priceBelow or priceAbove closes the
  // trade like a stop, so one closer than the floor is dropped at open. And it
  // covers an open trade: its stop cannot be moved closer than the floor.
  minStopDistanceAtr?: number;
  // Opt-in (2026-12-28): the target of a new futures trade, as a multiple of the
  // distance to its stop. The runner sets it on every futures_open with a stop,
  // whatever the model proposes. The strategy test plays exactly this; without
  // it a tested rule and the live agent end their trades in different places.
  // It takes the place of a capital policy's minRewardRisk, which judges targets
  // the model picks. Absent = the model picks the target (unchanged behaviour).
  targetR?: number;
  // Optional HARD floor on prediction-market entries (2026-09-24): the chosen
  // outcome's raw market probability at entry (the quote's entryProbability,
  // 0..100 points) must be at least this value or pm_open is rejected. Fees do
  // NOT count here (they belong to the forecast-edge and RR checks), so a
  // 19-point outcome fails a 20-point floor even when fees push its all-in
  // cost above 20. Absent = no floor (unchanged behaviour). Born from the
  // house prose rule "no PM outcome under 20" that prose alone never enforced.
  pmMinEntryProbabilityPct?: number;
  // Optional HARD forecast-edge rule (2026-10-07), as a share of the room left
  // to 100: a pm_open needs forecastProbability >= cost + pct% x (100 - cost),
  // where cost is the fee-inclusive entry (stake / net shares, points). At 16
  // that is price 50 -> 58, 70 -> 75, 85 -> 88. It never lowers the global
  // minimum edge, and with this set a pm_open WITHOUT a forecast is rejected
  // (an edge rule cannot be checked against a missing number). Born from house
  // prose ("beat the price by 16% of the gap") that no code enforced. Absent =
  // the global minimum edge only (unchanged behaviour).
  pmMinEdgeGapPct?: number;
  // Optional HARD overconfidence guard (2026-10-07): reject a pm_open whose
  // forecast exceeds the fee-inclusive cost by MORE than this many points,
  // and require a forecast while it is set. This constrains allowed actions;
  // it does not establish forecast calibration or profitability. Absent = no cap.
  pmMaxEdgePoints?: number;
  // Optional HARD cap on open bets per prediction-market EVENT (source + slug),
  // counting held open positions plus opens already accepted this cycle.
  // Bands listed as outcomes of ONE event are covered; separate events about
  // the same coin and date are capped by pmMaxOpenPerCoinHorizon below.
  // Absent = no per-event cap (unchanged behaviour).
  pmMaxOpenPerEvent?: number;
  // Optional HARD cap on open bets on the SAME COIN whose events end within
  // 24 h of each other, across different events (2026-10-07: 25 wallet x coin
  // x end-date groups held 2+ separate BTC 'end of 2026' events). Counts held
  // open positions plus opens accepted this cycle, per directly linked coin.
  // Only a known coin and a plausible end date group: no linked coin, or an
  // end that is missing, unparseable, already past or more than 5 years out
  // (venue sentinels), never blocks. A count cap, not a correlation model,
  // and only over the open positions the feed returns (/positions/pm serves at
  // most 200 open rows, newest first): a larger book is not fully counted.
  // Absent = no cap (unchanged behaviour).
  pmMaxOpenPerCoinHorizon?: number;
  // Optional HARD cutoff (minutes): reject a pm_open whose market closes within
  // this many minutes of the later of observation.asOf and the validation
  // clock (after the model call). Only a KNOWN, valid endDate can trip
  // it; venues publish null or sentinel end dates, so an unknown close never
  // blocks (the market's own open-time guard still applies). Absent = no cutoff.
  pmMinMinutesToClose?: number;
  // Optional horizon (days, 1..365) for the prediction-market board: only
  // markets with a KNOWN close inside that many days are listed, so none
  // further out can be opened (a pm_open names a listed ref). A
  // prediction-only agent with a horizon also stops searching by its first
  // watchlist coin alone: it is shown the most traded markets inside the
  // horizon on any topic (see horizonPmRows in observe.ts). Absent = the
  // board as before.
  pmMaxDaysToClose?: number;
}

export interface LimitsConfig {
  maxTradesPerDay: number;
  maxWritesPerCycle: number;
  maxDailyLossMusd: number;
  maxOpenMarginMusd: number;
}

/** Opt-in paper experiment. Percent fields are percentage POINTS, not fractions. */
export interface CapitalSizingPolicy {
  version: "equity_fraction_v1";
  futuresRiskPct: number;
  pmMaxLossPct: number;
  perTicketCapitalPct: number;
  totalCapitalPct: number;
  cashReservePct: number;
  minRewardRisk: number;
  /** Opt-in (owner 2026-10-08): a futures_open the model rates at or above
   * minConfidence uses these larger ticket and stop-risk limits instead of
   * the base ones. Every other cap (total, reserve, open margin, R:R) holds. */
  highConviction?: CapitalHighConviction;
}

export interface CapitalHighConviction {
  minConfidence: number;
  perTicketCapitalPct: number;
  futuresRiskPct: number;
}

export type CapitalBook =
  | { status: "unavailable"; reason: string }
  | {
      status: "ready";
      walletId: number;
      /** Marked spot + collateral, reduced by known negative position marks.
       * Positive open-position gains are excluded; this is NOT complete MTM. */
      conservativeEquityMusd: number;
      cashAvailableMusd: number;
      committedCapitalMusd: number;
    };

export interface CapitalSizingAdjustment {
  version: "equity_fraction_v1";
  basis: "owned_collateral_spot_marked_negative_position_marks_only";
  proposedAmountMusd?: number;
  sizedAmountMusd?: number;
  conservativeEquityMusd?: number;
  riskBudgetMusd?: number;
  /** Runner safety estimate, not a claim that the venue charges this fee. */
  feeBufferBps?: number;
}

export interface AbstentionConfig {
  // RESERVED (2026-08-19 honesty pass): the four booleans parse, validate,
  // and default to true, but NO code path currently branches on them — the
  // behaviors they describe are unconditionally enforced elsewhere (stale
  // quotes are rejected at quote-gating, missing quotes block opens,
  // insufficient balance rejects at the server). Setting any of them false
  // changes NOTHING today. Do not wire them without an owner decision:
  // making onStaleData:false actually trade on stale data is a risk-behavior
  // change, not a bug fix.
  onStaleData: boolean;
  onWeakSignal: boolean;
  onMissingQuote: boolean;
  onInsufficientBalance: boolean;
  minConfidence: number; // [0..1]; skip an action below this model confidence — ENFORCED
}

export interface SyncConfig {
  requirePollBeforeWrite: boolean;
}

export interface KillSwitchConfig {
  maxDrawdownMusd: number; // 0 = disabled
  maxConsecutiveRejects: number; // 0 = disabled
  maxConsecutiveModelFailures: number; // 0 = disabled
  onRateLimitPressure: boolean;
}

// What the agent declares it is optimizing for — so two similar-looking agents
// are distinguishable and the scorecard/Arena can read intent.
export const OBJECTIVE_PRIMARIES = [
  "realized_pnl",
  "risk_adjusted",
  "drawdown_control",
  "calibration",
] as const;
export type ObjectivePrimary = (typeof OBJECTIVE_PRIMARIES)[number];

export interface ObjectiveConfig {
  primary: ObjectivePrimary;
  secondary: string[];
  horizon?: string; // e.g. "7d"
}

// Opt-in capabilities beyond CoinRithm market reads + paper execution.
// RESERVED in v1: declared + validated here, wired into the runner in a later
// slice. `websearch` = external lookups (an injection surface + a cost — it can
// inform reasoning but NEVER widen a cap, since caps live in the runner);
// `indicators` = runner-computed RSI/MACD/etc. fed into the observation.
// `whale_context` reads bounded public prediction-market whale context only
// after the deterministic gate fires, and only when PM is in the venue scope.
// It never widens the candidate set or acts as a trading signal by itself.
// `universe_scan` (2026-08-18, direct user request): each cycle the runner
// pulls the top 24h movers across CoinRithm's tracked coin universe, resolves
// the top few into FULL watch entries (price, sentiment, indicators when that
// capability is also on) and appends them to the observation marked
// `discovered: true`. Downstream is unchanged by design: a discovered entry
// passes through the exact same risk gates as a watchlist symbol (blocklist
// still wins, caps/SL rules unchanged) — the capability widens the CANDIDATE
// SET for one cycle, never any cap. Off by default; without it the universe
// is invisible and only manual watchlist pairs are analyzed.
export const ALLOWED_CAPABILITIES = [
  "websearch",
  "indicators",
  "news",
  "universe_scan",
  "whale_context",
] as const;
export type Capability = (typeof ALLOWED_CAPABILITIES)[number];

export interface AgentSpec {
  name: string;
  description: string;
  spec: string; // expected SPEC_VERSION
  trigger: TriggerConfig;
  model?: ModelConfig; // omitted => hosted free-tier default (invalid for self-host)
  venues: Venue[];
  risk: RiskConfig;
  capitalSizing?: CapitalSizingPolicy;
  limits: LimitsConfig;
  abstention: AbstentionConfig;
  sync: SyncConfig;
  killSwitch: KillSwitchConfig;
  objective?: ObjectiveConfig;
  capabilities: Capability[];
  // Slice-2 gate policy (OKF intent). Omitted => DEFAULT_TRIGGER_POLICY.
  triggerPolicy?: TriggerPolicy;
  // What counts as a signal for THIS agent (signals.ts); omitted = defaults.
  signals?: Partial<import("./signals.js").SignalThresholds>;
  // Data diet: the indicator candle range (signals.ts); omitted = 1D (5m bars).
  data?: { indicatorRange?: import("./signals.js").IndicatorRange };
  // Market boundaries the agent scans inside each cycle (universe.ts).
  // Omitted => watchlist only, or today's top-gainers scan with universe_scan.
  universe?: UniverseConfig;
  // Opt-in, default off. When exactly true, a schema-enforcing model route may
  // only name this cycle's open futures position ids in futures_close and
  // futures_set_sltp (providerCapabilities.restrictPositionIds). Prompts,
  // parsing and validation do not change.
  constrainPositionIds?: boolean;
  // Opt-in, own model key only: the longest answer the model may write, in
  // tokens (DECISION_MAX_TOKENS_CHOICES). Omitted = the provider's default. The
  // scheduler drops it for agents on the shared model, whose budget reserves
  // the default.
  decisionMaxTokens?: number;
}

export const DECISION_MAX_TOKENS_CHOICES: readonly number[] = [
  2_048, 4_096, 8_192,
];

// Anthropic already gets this much without the setting.
const ANTHROPIC_DEFAULT_DECISION_TOKENS = 4_096;

/** The answer limit an agent opted in to, or undefined for the default. A
 *  value outside the choices, or one below the default, changes nothing. */
export function chosenDecisionMaxTokens(spec: AgentSpec): number | undefined {
  const chosen = spec.decisionMaxTokens;
  if (chosen === undefined || !DECISION_MAX_TOKENS_CHOICES.includes(chosen))
    return undefined;
  return spec.model?.provider === "anthropic" &&
    chosen < ANTHROPIC_DEFAULT_DECISION_TOKENS
    ? undefined
    : chosen;
}

/** Declared market boundaries; see universe.ts for semantics and defaults. */
export interface UniverseConfig {
  rank?: { min?: number; max?: number };
  minVolume24hUsd?: number;
  excludeStablecoins?: boolean;
  includeSectors?: string[];
  excludeSectors?: string[];
  sort?:
    | "gainers_24h"
    | "losers_24h"
    | "abs_change_24h"
    | "abs_change_1h"
    | "volume_24h"
    | "rank";
  resolveTop?: number;
  scanLimit?: number;
}

export interface ParsedSkill {
  spec: AgentSpec; // coerced + defaulted (run through validateSkill before use)
  body: string; // the markdown strategy body
  raw: Record<string, unknown>; // raw frontmatter for presence/secret checks
}

// ───────────────────────── Validation result (fail-closed) ──────────────────

export interface ValidationResult {
  valid: boolean;
  code?: string;
  reason?: string;
}

export const ok = (): ValidationResult => ({ valid: true });
export const fail = (code: string, reason: string): ValidationResult => ({
  valid: false,
  code,
  reason,
});

// ───────────────────────── Observation bundle ───────────────────────────────

export interface Freshness {
  status: string; // "fresh" | "stale" | "never_ingested" | ...
  ageSeconds?: number;
  asOf?: string;
  basis?: string;
}

export interface IndicatorContext {
  range: import("./signals.js").IndicatorRange;
  // Endpoint cadence, not a promise that all returned bars have this spacing.
  nominalIntervalSeconds: number;
  // Counts refer only to OHLC bars accepted by the indicator calculation.
  barCount: number;
  timestampedBarCount: number;
  checkedIntervalCount: number;
  irregularIntervalCount: number;
  intervalStatus: "regular" | "irregular" | "unknown";
  maxGapSeconds?: number;
  // Source t of the FINAL accepted bar, never market-price freshness.
  asOf?: string;
  // The last close and the 20 candles before it, none missing. Set only for an
  // agent whose entry conditions read a break of those 20 candles.
  breakoutWindowComplete?: boolean;
  // Recent cadence evidence only: Wilder ATR also depends on earlier bars.
  recent15: {
    barCount: number;
    intervalStatus: "regular" | "irregular" | "unknown";
  };
}

export interface OpenInterestContext {
  totalUsd: number;
  venues: string[];
  change1hPct: number | null;
  change1hVenues: string[];
  change24hPct: number | null;
  change24hVenues: string[];
  asOf: string;
  stale: boolean;
}

// A dated value: each positioning metric keeps its own provider time.
export interface DatedValue {
  value: number;
  asOf: string;
  stale: boolean;
}

// Binance positioning ratios (GET /api/agent/market derivatives.positioning,
// backend-v2 #136): account and top-trader long/short ratios, long share and
// taker buy/sell ratio, each with its own provider period time. Present only
// for the top coins by open interest.
export interface PositioningContext {
  venue: string;
  symbol: string;
  longShortAccountRatio?: DatedValue;
  longAccountPct?: DatedValue;
  topTraderPositionRatio?: DatedValue;
  takerBuySellRatio?: DatedValue;
}

export interface LiquidationWindow {
  longLiquidatedUsdt: number;
  shortLiquidatedUsdt: number;
  events: number;
  // LOWER BOUND of our capture uptime for the window, 0-100 (backend-v2 #139).
  capturedPct: number;
}

// OKX swap liquidations (derivatives.liquidations, backend-v2 #139):
// 1h / 24h sums with capturedPct = a LOWER BOUND of our capture uptime for
// the window (not exchange completeness).
export interface LiquidationContext {
  venue: string;
  instId: string;
  last1h: LiquidationWindow;
  last24h: LiquidationWindow;
  lastEventAt: string | null;
}

// Macro proxies (GET /api/agent/market macro, backend-v2 #137): Hyperliquid
// xyz perps that track indices, commodities, FX and rates. Same for every
// coin, so carried once per observation.
export interface MacroQuote {
  symbol: string;
  label: string;
  kind: string;
  price: number;
  change24hPct: number | null;
  asOf: string;
  stale: boolean;
}

export interface MacroContext {
  note: string;
  quotes: MacroQuote[];
}

// DeFi context (GET /api/agent/market defi, backend-v2 #147). chainTvl is the
// value locked on the chain associated with this asset by DefiLlama (not
// proof of a native token), NOT the coin's market value; stablecoinSupply is market-wide. Dates are the provider's.
export interface ChainTvlContext {
  chain: string;
  tvlUsd: number;
  // Response publication (HTTP Last-Modified), NOT when the TVL was observed.
  publishedAt: string | null;
  // When CoinRithm collected it (our clock), also NOT the observation time.
  fetchedAt: string | null;
  // The provider gives no observation time for the current TVL.
  sourceObservedAt: null;
  stale: boolean;
  dayAt: string | null;
  change1dPct: number | null;
  change7dPct: number | null;
}

export interface StablecoinSupplyContext {
  totalUsd: number;
  dayAt: string;
  change1dPct: number | null;
  change7dPct: number | null;
  stale: boolean;
}

// Observed order-book depth (GET /api/agent/market derivatives.depth,
// backend-v2 #150): ONE venue's visible book (Hyperliquid, at most 20 levels
// per side), not total market liquidity and not an executable fill. Per side:
// usd of the visible levels, reachPct (how far from the mid they reach),
// levels returned, complete (false: liquidity beyond reachPct is unknown).
export interface DepthSideContext {
  usd: number;
  reachPct: number;
  levels: number;
  complete: boolean;
}

export interface DepthContext {
  venue: string;
  bid: DepthSideContext | null;
  ask: DepthSideContext | null;
  asOf: string;
  stale: boolean;
}

// Independent collection clocks; fractional rates, never settlement changes.
export interface FundingVenueRate {
  role: "settlement_reference" | "context_only";
  venue: string;
  symbol: string;
  source: "paper_futures_reference" | "hyperliquid_predicted_fundings";
  rateFraction: number;
  intervalHours: number | null;
  hourlyEquivalentFraction: number | null;
  nextFundingTime: string | null;
  fetchedAt: string;
  sourceAt: null;
  ageSeconds: number;
  stale: boolean;
  freshnessBasis: "collection_time";
}
export interface FundingByVenueContext {
  rates: FundingVenueRate[];
  sameTime: false;
}

export interface WatchEntry {
  symbol: string;
  coinId: string | null; // resolved UCID; null if unresolvable
  name?: string;
  priceUsd?: number;
  change1h?: number;
  change24h?: number;
  change7d?: number;
  // Community sentiment for this coin (% bullish votes) — already fetched in the
  // /market context but previously stripped. A light regime read the model can lean
  // on (crowd lopsidedly bullish into a downtrend = a contrarian's tell).
  sentimentBullishPct?: number;
  // Sample count and UTC cohort day belong to the sentiment itself, not the
  // price/response clock. Missing fields mean unknown, not a fresh large sample.
  sentimentTotalVotes?: number;
  sentimentDayUtc?: string;
  sentimentUpdatedAt?: string;
  freshness?: Freshness;
  // Compact technical-indicator bundle (RSI/EMA/ATR/Bollinger/breakout) computed
  // from candles when the agent declares the `indicators` capability. Omitted
  // otherwise or when the candle fetch fails/is too sparse.
  indicators?: IndicatorSet;
  indicatorContext?: IndicatorContext;
  // true = this entry came from the `universe_scan` capability's top-movers
  // sweep, not the spec watchlist. Valid for THIS cycle only; the prompt labels
  // it so the model knows it is a discovered candidate, not a standing holding.
  discovered?: boolean;
  // With a declared `universe`: true when the screener confirmed this
  // watchlist coin is inside the boundaries this cycle, false when it is not,
  // absent when unverified. Only true (or discovered) allows a new entry.
  withinBoundaries?: boolean;
  // Canonical coin slug (the key the news graph uses). Carried so headlines can
  // be attributed to the coin without a second lookup.
  slug?: string;
  // Fundamentals (slice 2, 2026-09-02): the "fundamental analysis" leg the owner
  // asked for, sourced ONLY from calls the runner already makes (the /market
  // context this entry was built from, plus the one /news call the `news`
  // capability already pays for). Omitted when nothing is known.
  fundamentals?: CoinFundamentals;
  // Perpetual open interest (GET /api/agent/market derivatives.openInterest,
  // backend-v2 #133): single-side USD summed over Bybit + OKX, with its 1h /
  // 24h change over venues present at both times. Omitted when the API has
  // no reading; `stale` marks a reading older than three 15-minute buckets.
  openInterest?: OpenInterestContext;
  // Binance positioning ratios; omitted outside the top coins by OI.
  positioning?: PositioningContext;
  // OKX liquidations with capture coverage; omitted when none captured.
  liquidations?: LiquidationContext;
  // TVL on the chain DefiLlama associates with this coin; omitted otherwise.
  chainTvl?: ChainTvlContext;
  // One venue's observed order-book depth; omitted off the reviewed allowlist.
  depth?: DepthContext;
  fundingByVenue?: FundingByVenueContext;
  // What the server entry gate's perpetual-reference rule says about a NEW
  // futures open on this coin (GET /api/agent/market futuresEntryEligibility,
  // backend-v2 #106). Absent = unknown (older API): never blocks by itself.
  futuresEntryEligibility?: FuturesEntryEligibility;
}

// Compact per-coin fundamentals. Sources are ONLY calls the runner already
// makes (probed 2026-09-02): categories / marketCapRank / marketCapUsd from
// GET /api/agent/market/{coinId}; volume24hUsd from the SAME candles the
// `indicators` capability fetches (each bar's `v` is the tracked-exchange
// rolling 24h quote volume at that tick, so the LATEST bar is the 24h volume,
// never the sum); `headlines` from the one GET /api/agent/news call the `news`
// capability already pays for (curated coin<->news graph, importance-ranked,
// capped at 3, each with its publishedAt). No agent endpoint carries an
// "about" text, so none is here: absent > fabricated.
export interface CoinFundamentals {
  categories?: string[]; // CoinGecko sector tags, at most 3
  marketCapRank?: number;
  marketCapUsd?: number;
  volume24hUsd?: number; // rolling 24h quote volume on the tracked exchanges
  // Number of expected venues missing from the latest candle's volume, when
  // the server can establish coverage. Absent means coverage is unknown.
  volumeMissingVenues?: number;
  headlines?: Array<{
    title: string;
    at?: string; // publishedAt (ISO)
    importance?: number; // 0..10
    sentiment?: string; // bullish | bearish | neutral
  }>;
}

export interface OpenPosition {
  venue: Venue;
  id: number;
  walletId?: number; // originating book; retained only for opt-in capital context
  coinId?: string;
  symbol?: string;
  side?: string;
  status?: string;
  leverage?: number;
  marginMusd?: number;
  unrealizedPnlMusd?: number;
  // Signed cumulative funding in mUSD: positive = paid, negative = received.
  // Keep omission distinct from an explicit zero or null from the API.
  fundingPaidMusd?: number | null;
  fundingAppliedThrough?: string | null; // ISO timestamp, when available
  // Per-position prices the backend already returns on /positions/futures.
  // Surfaced so the model can orient triggers (take-profit vs markPrice,
  // stop-loss vs liquidationPrice) and tell a winner from a loser, instead of
  // proposing blind triggers the server rejects.
  entryPrice?: number;
  markPrice?: number;
  liquidationPrice?: number;
  stopLossPrice?: number;
  takeProfitPrice?: number;
  openedAt?: string; // ISO, from /positions/futures
  // The thesis this position was opened on, evaluated for THIS cycle (attached
  // by the runner from its persisted state; absent when the position predates
  // the thesis contract or was opened outside this runner).
  thesis?: ThesisView;
}

export interface SpotOrder {
  id: number;
  coinId?: string;
  symbol?: string;
  side?: string; // buy | sell
  orderType?: string;
  quantity?: number;
  status?: string;
  limitPrice?: number;
  stopPrice?: number;
}

// A coin the agent owns on spot (spotHoldings.ts).
export interface SpotHolding {
  symbol: string;
  coinId: string;
  quantity: number; // free to sell now
  inOrders?: number; // reserved by the agent's own resting sell orders
  avgCostUsd?: number; // average cost per coin
  valueUsd?: number; // quantity + inOrders at the observed price
}

export interface PmPosition {
  id: number;
  walletId?: number; // originating book; legacy positions remain manageable
  source?: string;
  slug?: string;
  outcomeExternalMarketId?: string;
  stakeMusd?: number;
  unrealizedPnlMusd?: number;
  status?: string;
  // Additive reads from /positions/pm so the model can re-judge a held bet:
  // the event title, which side it backs, the entry vs CURRENT probability
  // (0..100 points, current only on open positions and possibly null).
  title?: string;
  side?: string; // yes | no
  entryProbability?: number;
  currentProbability?: number;
  openedAt?: string;
  // The event's directly linked coins (slugs) and its end time, from the
  // additive /positions/pm `relatedCoins` / `eventEndDate` (open positions).
  // Absent on older backends: the position then never groups by coin.
  coins?: string[];
  endDate?: string;
  // The thesis this bet was opened on, evaluated for THIS cycle. PM has no close
  // endpoint, so an invalidated PM thesis is surfaced to the model (do not add,
  // let it settle), never auto-closed.
  thesis?: ThesisView;
}

// A recently-RESOLVED prediction-market position (the settlement-feedback loop):
// one of the agent's OWN bets that reached a terminal status (win/loss/void) since
// the last cycle, with its realized pnl. Reflective context for the observe phase
// — the agent reflects on what its predictions actually resolved to and adapts. It
// is NOT a new action; the runner never bets off it. Sourced from
// /positions/pm's additive `recentlyResolved` array (delivered ~once per
// resolution; dedupe is the consumer's job, but a short capped window is fine to
// re-show). Paper-only, like everything else here.
export interface PmResolution {
  id: number;
  eventTitle?: string;
  slug?: string;
  side?: string; // yes | no
  status?: string; // settled_win | settled_loss | void_refunded
  pnlMusd?: number;
  stakeMusd?: number;
}

// A discovered, quote-ready prediction-market candidate the model may pick from
// (PM markets are not coins, so they come from discovery, not the watchlist).
export interface PmMarket {
  // Short, stable per-cycle handle (pm1, pm2, …) the model copies instead of the
  // long outcomeExternalMarketId. Small free models (Llama 3.1 8B) reliably copy a
  // 3-char ref but mis-copy a 40-char hex/uuid id → pm_market_not_discovered. The
  // runner resolves the ref back to {source,slug,outcomeExternalMarketId} pre-validation.
  ref?: string;
  source: string;
  slug: string;
  outcomeExternalMarketId: string;
  // The outcome's label + the market's CURRENT probability (0..1). Without these
  // the model sees a market exists but not its odds, so it can never decide the
  // market is mispriced — the reason agents never bet PM. The edge = |model − market|.
  outcomeName?: string;
  probability?: number;
  title?: string;
  freshness?: Freshness;
  // Event-level 24h notional volume (USD) from the discover payload's
  // `volume24h` (COALESCE'd to 0 by the backend, so present on every event;
  // probe-confirmed 2026-07-10 against the discover controller). Shared by all
  // outcomes of an event. Used by the mechanical BENCHMARK agents' deterministic
  // "highest-volume eligible not-already-held" pick rule; LLM agents ignore it.
  // Optional so an older backend that omits it degrades to discovery order.
  volumeUsd?: number;
  // Event-level fundamentals from the SAME discover payload (slice 2): the
  // resolution date and the venue-reported liquidity (USD). The discover row
  // carries no 24h probability change, so that is deliberately NOT here
  // (absent > fabricated).
  endDate?: string;
  liquidityUsd?: number;
  // The event's directly linked coins (slugs) from the discover row's
  // additive `relatedCoins` (admin-rejected links excluded at the API).
  // Absent on older backends. Feeds risk.pmMaxOpenPerCoinHorizon.
  coins?: string[];
  quality?: PmQuality;
  decisionSupport?: PmDecisionSupport;
  // Event-level cross-venue consensus from the discover row's
  // `referenceProbability`. Shared by every outcome row of the event and NOT
  // mapped onto this row's outcome: it prices `consensus.outcome` (or, for a
  // binary event with outcome null, the event's YES side). Never flipped or
  // re-oriented here. Absent = older backend; null = no current consensus or
  // an unusable payload. Either way it is unknown, never agreement.
  consensus?: PmConsensus | null;
  // Event-level settlement terms from the discover row's `resolution`
  // (backend-v2 #111): the same rule the public event page shows, bounded.
  // Absent = older backend; null = the row carried nothing usable. Either
  // way the terms are unknown, never assumed from the title.
  rules?: PmSettlementRule | null;
  // This outcome's own settlement rule when `rules.scope` is "per_outcome",
  // bound by provider market id at the API. Absent when the rule is not
  // per-outcome.
  outcomeRule?: PmOutcomeRule;
}

// The agent's OWN settled PM forecast record, from the optional
// `pmCalibration` block of GET /api/agent/performance. Present in the
// observation only with at least PM_CALIBRATION_MIN_SETTLED settled forecasts.
// Brier is 0..1 (lower is better); percentages are whole 0..100 points.
export interface PmCalibration {
  settled: number;
  brierAgent: number | null; // the agent's own forecasts
  brierMarket: number | null; // the market price at entry, same bets
  meanForecastPct: number | null; // what the agent said on average
  winRatePct: number | null; // how often those bets actually won
  bands: Array<{
    fromPct: number;
    toPct: number;
    n: number;
    meanForecastPct: number;
    winRatePct: number;
  }>;
}

export interface PmSettlementRule {
  // False when the venue publishes no real rule (a question-only body).
  published: boolean;
  text?: string; // bounded; ends in "…" when cut
  // Named outlets the venue says it settles from (Kalshi), at most 3.
  sources?: string[];
  // "per_outcome": each outcome row carries its own `outcomeRule`, and `text`
  // is only a rule identical in every market. Absent = not determined.
  scope?: "per_outcome";
}

// One outcome's own settlement rule (bounded for the prompt), or why it is
// unknown. Never another outcome's text.
export type PmOutcomeRule =
  | { primary: string; secondary?: string }
  | {
      unknown:
        | "source_rules_unavailable"
        | "market_not_found"
        | "rule_missing"
        | "conflicting_duplicates"
        | "unreadable";
    };

export interface PmConsensus {
  prob: number; // 0..1, the same scale as PmMarket.probability
  venues: number; // how many venues the reference combines
  spreadPts: number; // 0..100 points of disagreement between those venues
  kind: "binary" | "leader";
  outcome: string | null; // the outcome it prices; null on binary = YES side
}

// Bounded server evidence, not a probability of winning. Missing stays unknown.
export interface PmQuality {
  decisionEligible?: boolean;
  warningReasons: string[];
  blockReasons: string[];
  policyVersion?: string;
  assessedAt?: string;
  reasonsOmitted?: boolean;
}

export interface PmDecisionSupport {
  qualityScore?: number;
  qualityTier?: string;
  qualityCapReason?: string | null;
  spreadTier?: string;
  liquidityTier?: string;
  volumeTier?: string;
  flags?: Partial<
    Record<
      | "thinMarket"
      | "inactiveMarket"
      | "highAmbiguity"
      | "nearResolution"
      | "staleData",
      boolean
    >
  >;
}

// A deterministic "this cycle has tradeable structure" flag, computed from the
// watch indicators BEFORE the model runs. content-engine's lesson (and the
// preflight-gate design): don't ask a cautious free-tier brain "is something
// happening?" — DETECT it deterministically and hand it over, so the model acts on
// real structure instead of defaulting to "no clear setup". The `bias` is the
// trend-following read; a contrarian/mean-reversion agent fades it using the same
// facts in `note`.
export interface SetupSignal {
  symbol: string;
  // `entry_rule` is a coin that meets every condition of the agent's own entry
  // rule (risk.entryPredicates with candle conditions); the rest are structure.
  kind:
    | "breakout"
    | "breakdown"
    | "uptrend"
    | "downtrend"
    | "stretched"
    | "entry_rule";
  bias: "long" | "short" | "fade-long" | "fade-short";
  strength: number; // 0..1 rough conviction the structure is real
  note: string; // compact factual one-liner the model reads
  // If you ALREADY hold a position on this symbol, its side — so the model MANAGES
  // it (trail / add-only-if-room / cut) instead of re-proposing an open that just
  // hits the margin cap and wastes the cycle (DUPLICATE_INTENT_SUPPRESS).
  held?: "long" | "short";
}

// A compact, enrichment-gated news item fed into the decide context (only with
// the `news` capability). Importance 0..10 (>=8 = market-moving); the market
// catalyst layer the price chart can't show.
export interface NewsItem {
  title: string;
  source?: string;
  sentiment?: string; // bullish | bearish | neutral
  importance?: number; // 0..10
  ageHours?: number;
  publishedAt?: string; // ISO
  coins?: string[]; // related coin slugs
  // Provenance the API already returns: the source article (http/https only)
  // and the news judge's category (markets, regulation, security, ...).
  url?: string;
  category?: string;
}

export type WhaleContextStatus = "available" | "partial" | "unavailable";
export type WhaleContextFailure =
  "timeout" | "network_error" | "http_error" | "invalid_payload";

export interface WhaleTradeContext {
  source: string;
  eventSlug: string;
  eventTitle?: string;
  marketQuestion?: string;
  side: string;
  outcome?: string;
  usdValue?: number;
  price?: number;
  sourceMarketRef?: string;
  valueBasis?: string;
  evidenceType?: string;
  evidenceRef?: string;
  nativeValue?: number;
  nativeCurrency?: string;
  availability?: "live" | "delayed" | "unavailable";
  tradedAt?: string;
  observedAt?: string;
  latencySeconds?: number;
  walletAddress?: string;
}

export interface WhaleWalletFillContext {
  eventSlug?: string;
  eventTitle?: string;
  marketQuestion?: string;
  side?: string;
  outcome?: string;
  usdValue?: number;
  price?: number;
  evidenceType?: string;
  tradedAt?: string;
  sourceMarketRef?: string;
}

export interface WhaleWalletContext {
  source: string;
  address: string;
  asOf?: string;
  summary30d?: {
    basis?: string;
    windowStart?: string;
    tradeCount?: number;
    notionalUsd?: number;
    buyNotionalUsd?: number;
    sellNotionalUsd?: number;
  };
  rollup?: {
    available?: boolean;
    coveredDays?: number;
    from?: string;
    to?: string;
    computedAt?: string;
  };
  daily: Array<{
    day?: string;
    tradeCount?: number;
    buyCount?: number;
    sellCount?: number;
    notionalUsd?: number;
  }>;
  recentFills: WhaleWalletFillContext[];
}

export interface WhaleContext {
  status: WhaleContextStatus;
  fetchedAt: string;
  coverage: "relevant_events" | "no_relevant_events";
  trades: WhaleTradeContext[];
  wallets: WhaleWalletContext[];
  omitted: number;
  reason?: WhaleContextFailure;
}

/** A coin that an entry condition measures but the agent does not watch. */
export type ReferenceCoin = Pick<
  WatchEntry,
  | "symbol"
  | "coinId"
  | "change1h"
  | "change24h"
  | "change7d"
  | "freshness"
  // Only when a condition reads this coin's candles.
  | "indicators"
  | "indicatorContext"
>;

export interface Observation {
  asOf: string; // server time the bundle was built
  scopes: string[];
  cashAvailableMusd: number | null;
  equityMusd: number | null;
  capitalBook?: CapitalBook;
  openPositions: OpenPosition[]; // open FUTURES positions
  openOrders: SpotOrder[]; // resting SPOT orders
  // Coins this book owns, for an agent that trades spot. Absent = not read or
  // unknown, [] = none.
  spotHoldings?: SpotHolding[];
  // Value of the owned coins that spotHoldings could not name.
  spotUnlistedMusd?: number;
  pmPositions: PmPosition[]; // open prediction-market positions
  pmResolutions: PmResolution[]; // recently-settled PM bets (settlement-feedback loop; reflective context, not an action)
  pmMarkets: PmMarket[]; // discovered quote-ready PM candidates (only if pm venue)
  // Own settled PM forecast record (pm venue, non-mechanical, >= 20 settled);
  // read at most once per 30 minutes per credential, omitted when unavailable.
  pmCalibration?: PmCalibration;
  watch: WatchEntry[];
  setups: SetupSignal[]; // deterministic per-cycle structure flags (see SetupSignal)
  // Base symbols whose latest closed candle the model already judged (only with
  // triggerPolicy.oncePerCandle): no new entry until their next candle.
  restingCoins?: string[];
  // Evidence for risk.entryPredicates on coins outside `watch`. Never tradable.
  references?: ReferenceCoin[];
  // Market-wide mood (the Fear & Greed index) — a one-line regime read fetched once
  // from the /market context. Risk-on/off colour for every decision this cycle.
  marketMood?: { fearGreed: number; label: string; fetchedAt?: string };
  // Macro proxies (indices, commodities, FX, rates), once per observation.
  macro?: MacroContext;
  // Total stablecoin supply (market-wide), once per observation.
  stablecoinSupply?: StablecoinSupplyContext;
  syncCursor: string | null; // advanced from /trades
  positionReads?: { futures: boolean; pm: boolean }; // complete open books
  riskReadIssue?: string; // new exposure is unsafe even if HTTP succeeded
  newClosedTrades: Array<Record<string, unknown>>; // fired stops/liqs/settlements
  polledBeforeWrite: boolean; // whether this cycle synced /trades first
  news?: NewsItem[]; // recent high-importance watchlist news (only with `news` capability)
  whaleContext?: WhaleContext; // bounded public PM context, only after gate fires
  // Universe context beyond the resolved candidates (only with `universe_scan`):
  // the remaining top movers as symbol + 24h change, so the model sees breadth
  // without the runner paying a resolve/market call per row.
  universeMovers?: Array<{
    symbol: string;
    name?: string;
    change24hPct?: number;
    priceUsd?: number;
  }>;
}

// ───────────────────────── Thesis (why a position exists, what kills it) ────
// Slice 2 of "house agents are not fun" (2026-09-02). A position is opened ON a
// thesis and closed when that thesis is INVALIDATED, not only when a stop-loss /
// take-profit fires or a small adverse tick spooks the model. The model states
// the thesis inside the open action; the runner persists it with the position
// (RunState.theses, keyed "<venue>:<positionId>") and, every cycle, evaluates the
// machine-readable parts itself (price / probability levels, time in trade),
// closing a futures position whose thesis broke. The free-text `catalyst` is the
// model's to re-judge each cycle. The stop-loss stays the hard backstop; the
// thesis is the exit the trade was DESIGNED with.
export interface ThesisInvalidation {
  // futures / spot: the idea is dead when the mark trades at or below /
  // at or above this level (an EXIT level, not a target).
  priceBelow?: number;
  priceAbove?: number;
  // prediction markets, 0..100 points of the backed outcome's CURRENT market
  // probability. Surfaced to the model only: there is no PM close endpoint.
  probabilityBelow?: number;
  probabilityAbove?: number;
  // time stop: the thesis has not played out after this long in the trade.
  maxHoldMinutes?: number;
  // free text: the event/outcome whose occurrence proves the thesis wrong.
  // Never machine-evaluated; the model re-judges it while it manages the position.
  catalyst?: string;
}

export interface Thesis {
  summary: string;
  invalidation: ThesisInvalidation;
}

// A thesis bound to a live position, persisted with the run state.
export interface PositionThesis extends Thesis {
  venue: Venue;
  positionId: number;
  symbol?: string; // futures
  side?: string; // long | short | yes | no
  source?: string; // pm
  slug?: string; // pm
  outcomeExternalMarketId?: string; // pm
  openedAt: string; // ISO
  entryPrice?: number; // futures fill
  entryProbability?: number; // pm, 0..100 points
}

// The thesis as the model sees it on an open position THIS cycle.
export interface ThesisView extends Thesis {
  holdMinutes: number;
  status: "intact" | "invalidated";
  invalidatedBy?: string; // the breached condition, human-readable
}

// ───────────────────────── Model decision + actions ─────────────────────────

export type ProposedAction =
  | {
      type: "futures_open";
      symbol: string;
      side: "long" | "short";
      leverage: number;
      marginMusd: number;
      stopLossPrice?: number | null;
      takeProfitPrice?: number | null;
      confidence?: number;
      rationaleSummary?: string;
      // The thesis this open is made on (see Thesis). Optional at the parser so
      // a weak model's omission never zeroes a valid trade; the prompt requires it.
      thesis?: Thesis;
    }
  | {
      type: "futures_close";
      positionId: number;
      fraction?: number;
      confidence?: number;
      rationaleSummary?: string;
    }
  | {
      type: "futures_set_sltp";
      positionId: number;
      stopLossPrice?: number | null;
      takeProfitPrice?: number | null;
    }
  | {
      type: "spot_order";
      symbol: string;
      side: "buy" | "sell";
      orderType: "market" | "limit" | "stop";
      quantity: number;
      limitPrice?: number;
      stopPrice?: number;
      confidence?: number;
      rationaleSummary?: string;
      thesis?: Thesis;
    }
  | { type: "spot_cancel"; orderId: number }
  | {
      type: "pm_open";
      // The model may identify the market by a short ref (pm1…pmN, preferred) OR
      // the full id triple. The runner's resolvePmRef() fills in the triple from
      // the ref before validation, so source/slug/outcomeExternalMarketId are
      // present by the time the validator / act phase read them.
      ref?: string;
      source: string;
      slug: string;
      outcomeExternalMarketId: string;
      stakeMusd: number;
      confidence?: number;
      rationaleSummary?: string;
      // The agent's OWN probability (1..99) that the backed side wins, formed from
      // the question/resolution criteria/deadline — NOT the market price. Recorded
      // separately from the entry price for the agent's public calibration record.
      // The runner clamps it to [1,99] and OMITS it when absent/unparseable (a bad
      // forecast never blocks the trade); it is NEVER defaulted to the market price.
      forecastProbability?: number;
      thesis?: Thesis;
    };

export type ActionVenue = Venue;

export function actionVenue(a: ProposedAction): ActionVenue {
  if (a.type.startsWith("futures")) return "futures";
  if (a.type.startsWith("spot")) return "spot";
  return "pm";
}

export function isWriteAction(_a: ProposedAction): boolean {
  // Every proposed action mutates state (set-sltp/cancel included). The model
  // never proposes a read; reads are the runner's job during observe.
  return true;
}

export function isOpenAction(
  a: ProposedAction,
): a is Extract<
  ProposedAction,
  { type: "futures_open" | "spot_order" | "pm_open" }
> {
  return (
    a.type === "futures_open" || a.type === "spot_order" || a.type === "pm_open"
  );
}

// Gross mUSD a spot BUY consumes. The validator (per-trade cap + balance gate)
// and the runner (running-cash decrement) BOTH size with this one function so
// they can never diverge. Sizing: limit -> limitPrice*qty, stop -> stopPrice*qty,
// market -> the server-computed `estimatedCostMusd` (preferred) or
// executionPrice*qty. Returns undefined when no price is available (e.g. an
// unpriced market quote) so callers FAIL CLOSED instead of treating it as $0.
export function spotBuyCost(
  action: Extract<ProposedAction, { type: "spot_order" }>,
  quote?: QuoteEvidence,
): number | undefined {
  if (action.orderType === "limit") {
    return typeof action.limitPrice === "number"
      ? action.limitPrice * action.quantity
      : undefined;
  }
  if (action.orderType === "stop") {
    return typeof action.stopPrice === "number"
      ? action.stopPrice * action.quantity
      : undefined;
  }
  // market: prefer the server's gross notional, else derive from the fill price.
  if (typeof quote?.estimatedCostMusd === "number")
    return quote.estimatedCostMusd;
  return typeof quote?.executionPrice === "number"
    ? quote.executionPrice * action.quantity
    : undefined;
}

export interface Decision {
  decision: "skip" | "act";
  reason?: string; // when skip — short label
  // The model's own 1-2 sentence analysis of THIS cycle ("show your work").
  // Optional + capped; surfaced in the Arena terminal so users can watch the
  // agent reason, debug it, and share it. Previously impossible: the decision
  // schema was .strict() and the prompt only ever asked for a short reason.
  rationale?: string;
  confidence?: number;
  actions: ProposedAction[]; // empty when skip
}

// Read-only quote the runner fetches for an open BEFORE validating/executing.
// Field-name note (verified against the live backend): the FUTURES quote returns
// `entryPrice`/`liquidationPrice`, but the SPOT quote returns `executionPrice`
// (live fill price) + `estimatedCostMusd` (gross notional = price * qty) and
// NEVER an `entryPrice`. Both are carried so each venue reads its own field.
export interface QuoteEvidence {
  eligible: boolean;
  blockReasons?: unknown;
  entryPrice?: number; // futures fill price
  liquidationPrice?: number; // futures
  executionPrice?: number; // spot fill price
  // PM raw outcome probability in 0..100 POINTS, not the fee-inclusive cost.
  entryProbability?: number;
  // PM quote evidence: total stake and net shares bought after friction/fees.
  // Break-even cost points = 100 * stakeMusd / sharesEstimate; can exceed 100.
  stakeMusd?: number;
  sharesEstimate?: number;
  estimatedCostMusd?: number; // spot gross notional (server-computed)
  estimatedFeeMusd?: number; // spot modeled entry fee, separate from gross
  futuresFeeBps?: number;
  estimatedEntryFeeMusd?: number;
  cashRequiredMusd?: number;
  // Futures funding quote returned by /futures/quote. The nested object is
  // retained for planned-action evidence; omitted means an older/malformed
  // response did not carry it, while null means the API explicitly reported
  // that no funding rate was available. `estimatedPerIntervalMusd` keeps its
  // own null-versus-zero distinction.
  funding?: FuturesFundingQuoteEvidence | null;
  freshness?: Freshness;
  // PM open-time quality-gate PREVIEW (distinct from eligible/blockReasons, which
  // describe the mock-entry SHAPE gate). openBlocked=true means a pm/open right now
  // would be rejected 422 by the quality gate (quality state missing/stale, or
  // decisionEligible=false). The runner uses it to SKIP a blocked PM candidate
  // early instead of burning the open attempt on a guaranteed 422.
  openBlocked?: boolean;
  openBlockReasons?: unknown;
}

export interface FuturesFundingQuoteEvidence {
  venue?: string;
  symbol?: string;
  rate?: number;
  intervalHours?: number;
  nextFundingTime?: string;
  asOf?: string;
  estimatedPerIntervalMusd?: number | null;
  annualizedRate?: number;
}

// ───────────────────────── Per-session run state ────────────────────────────

export interface RunState {
  /** Exact checkpointed v2 request; validated before replay, never model-controlled. */
  pmPaperV2Pending?: unknown;
  runId: string;
  cyclesRun: number;
  // Legacy total of every successful write. Kept for durable run telemetry;
  // entry limits use riskIncreasesToday so closes/protection never consume or
  // get blocked by the daily entry budget.
  writesToday: number;
  riskIncreasesToday: number;
  realizedPnlMusd: number; // session realized (for drawdown)
  peakRealizedMusd: number;
  consecutiveRejectCycles: number;
  consecutiveModelFailures: number;
  rateLimitHits: number;
  disabled: boolean;
  disabledReason?: string;
  dayKey: string;
  cursor: string | null; // /trades updatedSince cursor (the `asOf` to send next)
  seen: string[]; // dedupe key "venue:id" for closed trades already processed
  syncKeyId?: number; // public numeric /me identity only
  syncWalletId?: number;
  bookings?: Record<string, { pnl: number; day: string }>;
  // Venues with results the session total never saw, and the peak at the last
  // poll. While it is set a drawdown limit cannot be checked.
  sessionGap?: { venues: string[]; peakMusd: number };
  realizedPnlTodayMusd: number; // today's realized PnL (reset by rollDay) — daily-loss cap
  consecutiveExecFailures: number; // validated-but-failed live writes in a row
  intentSeq: Record<string, number>; // per-intent counter -> stable idempotency keys
  // Slice-2 gate state (optional; absent on older persisted state). Epoch-ms of
  // recent LLM calls (for maxLlmCallsPerHour), the last call time + its trigger
  // fingerprint (for debounce).
  llmCallTimestamps?: number[];
  lastLlmCallAt?: number;
  // Last call that showed prediction markets, while newer ones left them out.
  pmLookedAt?: number;
  lastTriggerFingerprint?: string;
  // Last closed candle the model judged per coin (triggerPolicy.oncePerCandle).
  candleLooks?: Record<
    string,
    {
      at: string;
      range?: IndicatorContext["range"];
      looks: number;
      /** Recency in this bounded history. Older saved states lack it. */
      order?: number;
    }
  >;
  // Permanent model failures count only for the same attempted provider/model
  // and can request a provider hold, never an agent disable. Legacy counters
  // without route attribution are discarded on the next cycle.
  consecutivePermanentModelErrors?: number;
  permanentModelErrorRoute?: { provider: string; model: string };
  // Repeated rejected CoinRithm credentials remain an independent stop reason.
  consecutiveAuthFailures?: number;
  // Slice-3 memory: a compact rolling journal of the agent's recent MOVES (its own
  // trades + the thesis behind them, newest last). Injected back into the prompt so
  // the agent has continuity — it manages a position remembering WHY it opened it,
  // and doesn't re-open an idea it just acted on. Rides in the persisted state JSON
  // (no DB change). Capped so it can't grow the prompt.
  journal?: Array<{ at: string; did: string }>;
  // Slice 2 (2026-09-02): the thesis each open position was opened on, keyed
  // "<venue>:<positionId>" (futures / pm). Rides in the same persisted state JSON
  // (file for self-host, agent_runtime.agent_state for hosted) - no DB change.
  // Pruned when the position is gone; evaluated every cycle by the runner.
  theses?: Record<string, PositionThesis>;
  // The actions the server or runner refused in the last decision that reached
  // validation (code + short reason), shown in the next prompt so the model
  // fixes the cause instead of resubmitting the same action. Live 2026-10-08:
  // 715 futures_set_sltp rejections in 24 h over 201 positions, one position
  // resubmitted 48 times. Rides in the persisted state JSON; capped.
  lastRejections?: LastRejection[];
}

export interface LastRejection {
  at: string;
  action: string;
  code: string;
  reason?: string;
}

export interface AgentTrace {
  runId?: string;
  decisionId?: string;
  strategyLabel?: string;
  confidence?: number;
  rationaleSummary?: string;
  observationHash?: string;
  indicatorVersion?: string;
}

export interface ApiResult {
  ok: boolean;
  status: number;
  data: unknown;
  retryAfterSeconds?: number;
  rateLimitRemaining?: number;
  ledgerEventId?: string | null;
}

// One proposed action after the runner has fetched its quote evidence and
// decided whether the caps permit it.
export interface PlannedAction {
  action: ProposedAction;
  accepted: boolean;
  code?: string; // rejection code when accepted=false
  reason?: string;
  quote?: QuoteEvidence;
  executed?: boolean;
  /** V2 close accepted but exposure remains open; accounting is separate. */
  executionPending?: boolean;
  executionReplayed?: boolean;
  /** A newly accepted v2 intent/fill consumes write budget; replay does not. */
  writeRecorded?: boolean;
  result?: unknown;
  capitalSizing?: CapitalSizingAdjustment;
  /** Set when the runner replaced the model's futures take-profit; persisted
   * with the cycle so the requested target is never lost. */
  takeProfitRepair?: TakeProfitRepair;
  /** Set when the runner moved a stop out to the agent's smallest distance. */
  stopRepair?: StopRepair;
}

export interface StopRepair {
  requestedStopLossPrice: number;
  appliedStopLossPrice: number;
  /** What the model asked for before the target followed the stop. */
  requestedTakeProfitPrice: number | null;
  /** The setting that decided, e.g. "risk.minStopDistancePct 2". */
  minDistance: string;
}

export interface TakeProfitRepair {
  requestedTakeProfitPrice: number | null;
  appliedTakeProfitPrice: number;
  reason: "missing" | "wrong_side" | "below_reward_risk_floor" | "own_multiple";
}

export interface CycleResult {
  /** Private non-enumerable evidence. Never forward through AgentTrace/public APIs. */
  decisionInputRecord?: DecisionInputRecord;
  decision: "skip" | "act";
  skipReason?: string;
  // Reasoning surfaced to the Arena terminal (keystone transparency). rationale
  // = the model's PARSED, sanitized short analysis this cycle; confidence =
  // decision-level 0..1. rawModelOutput is DEPRECATED and always left undefined:
  // the full raw model text is NEVER persisted (no-CoT privacy policy — matches
  // the frontend promise + CLAUDE.md data-retention). Kept only for type stability.
  rationale?: string;
  confidence?: number;
  rawModelOutput?: string;
  planned: PlannedAction[];
  modelFailed?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  /** Reliability slice 1 (2026-08-26): a PERMANENT provider/model failure
   * (404/410/decommission class) no longer disables the agent. The runner
   * reports the hold; the scheduler aggregates holds into a fleet-wide
   * provider circuit (skip-claiming + backoff probes). User pauses, revoked
   * credentials, drawdown and safety stops keep using `disabled`. */
  providerHold?: { provider: string; model: string; error: string };
  live: boolean;
  // Privacy-safe decision-input receipt. The digest binds the exact structured
  // Observation; the version identifies the deterministic indicator algorithm.
  observationHash?: string;
  indicatorVersion?: string;
  // ── Metering (slice 2): per-cycle usage accounting — the data the future credit
  // system + tier pricing read. Recorded for EVERY cycle (incl. gated heartbeats).
  triggerCodes?: string[]; // which gate triggers fired this cycle
  llmCallMade?: boolean; // false on a gated no-trigger heartbeat
  tokensIn?: number; // prompt tokens (provider-reported)
  tokensOut?: number; // completion tokens
  estimatedCostUsd?: number; // notional cost from a per-provider rate (0 for free tiers)
  // The provider's OWN usage report for this cycle's call, when it sent one
  // (tokensIn/tokensOut fall back to a chars/4 estimate; this never does).
  // Paid metering prices only this. Cache fields appear only when reported.
  providerUsage?: {
    promptTokens: number;
    completionTokens: number;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
    cacheWrite5mTokens?: number;
    cacheWrite1hTokens?: number;
  };
  // Hosted router truth. Configured model remains immutable on the agent; these
  // fields say what actually served this cycle and why. Attempts are bounded to
  // two and sanitized before persistence (no prompt/output/key material).
  effectiveProvider?: string;
  effectiveModel?: string;
  routeReason?: string;
  routeAttempts?: DecideRouteAttempt[];
  decisionType?: "act" | "skip" | "gate_skip" | "model_error";
  writeAttempted?: number; // actions the model proposed
  writeAccepted?: number; // actions that passed validation (+ executed when live)
  // The NON-opened opportunity this cycle reported to the backend (kills evaluation
  // selection bias): abstained (model skipped while PM markets were listed),
  // forecast_only (it forecast but did not trade), or quote_expired (a validated
  // pm_open the server rejected at act time). At most ONE per cycle (the cohort/
  // universe field carries the breadth). Present only when an opportunity was
  // confirmed by a successful API result (live + capture flag on).
  opportunity?: PostedOpportunity;
  // Outcome of the single report-method invocation, including unconfirmed
  // attempts. An HTTP error or transport-unknown result is not proof of storage.
  opportunityReport?: OpportunityReport;
}

export interface OpportunityReport {
  opportunity: PostedOpportunity;
  outcome: "confirmed" | "http_error" | "unknown";
  // Zero means no usable HTTP response; never infer rejection from it.
  status: number;
}

// The compact record of a reported opportunity, surfaced on CycleResult for
// observability + tests. Mirrors the POST /api/agent/pm/opportunity body.
export interface PostedOpportunity {
  kind: "abstained" | "forecast_only" | "quote_expired";
  source?: string;
  slug?: string;
  outcomeExternalMarketId?: string;
  universeSize?: number;
  forecastProbability?: number;
  marketProbability?: number;
  reasonCode?: string;
}

// ───────────────────────── Resolver (folder-as-architecture) ────────────────

// One structural problem found while compiling an agent folder. The resolver is
// fail-closed: ANY issue aborts before the spec is built or run.
export interface ResolveIssue {
  code: string;
  message: string;
  path?: string; // the offending file / $ref, relative + posix
}

export interface Provenance {
  // Which source file each top-level config block came from (posix paths).
  sources: Record<string, string>;
  // Every source file consulted, in the order it was read.
  mergeOrder: string[];
  // Active skill names in prompt order (later = layered later, NOT more power).
  includeOrder: string[];
}

// The output of compiling an agent (single file OR decomposed folder) — the
// deterministic input to buildSpec(). The machine-read config and the prose the
// LLM reads are kept strictly separate (the spine).
export interface ResolvedAgent {
  inputPath: string;
  isDirectory: boolean;
  rawFrontmatter: Record<string, unknown>; // merged config, pre-defaults
  mergedProse: string; // what the LLM reads (already secret-scanned)
  proseParts: Array<{ source: string; text: string }>;
  provenance: Provenance;
  contentHashes: Record<string, string>; // posix path -> sha256
}
