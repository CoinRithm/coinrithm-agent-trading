// The execution loop: observe -> decide (BYO model) -> validate -> act across
// spot, futures, and prediction markets. Dry-run never writes. Live uses
// idempotency keys + agentTrace and exports run evidence. The client + provider
// are injected so the loop is fully unit-testable with no network/model calls.

import { signalThresholdsOf } from "./signals.js";
import { CoinRithmClient, ProvenanceReport } from "./client.js";
import { Provider, classifyProviderFailure } from "./providers.js";
import { COINRITHM_API } from "./version.js";
import {
  isOpenAction,
  AgentSpec,
  RunState,
  CycleResult,
  Decision,
  PlannedAction,
  ProposedAction,
  PmMarket,
  PostedOpportunity,
  QuoteEvidence,
  Thesis,
  spotBuyCost,
  DEFAULT_TRIGGER_POLICY,
  CapitalSizingAdjustment,
  LastRejection,
  StopRepair,
  TakeProfitRepair,
  chosenDecisionMaxTokens,
} from "./types.js";
import {
  canAddToFutures,
  capitalBudgetOf,
  usesCapitalSizing,
  prepareCapitalAction,
  validateCapitalAction,
  capitalCashCost,
} from "./capitalSizing.js";
import { decideMechanical } from "./mechanical.js";
import { noteCandleLooks, restingCoins } from "./candleLooks.js";
import {
  askAgain,
  entryCandidates,
  entryView,
  isRuleFlag,
  OUTSIDE_MARKET,
  overlooksAll,
} from "./entryCandidates.js";
import { allowedSetups, fullyRuled, ruledSides } from "./entryPredicates.js";
import {
  estimateCostUsd,
  evaluateGate,
  noteLlmCall,
  pmCanWait,
} from "./gate.js";
import { baseSymbol, scanSetups } from "./setups.js";
import { hasStopFloor, moveStopOut, stopFloorOf } from "./stopFloor.js";
import { futuresEntryPreflight } from "./futuresEligibility.js";
import { reconcileObservation } from "./reconcileObservation.js";
import { createOpportunityReporter } from "./opportunityReporter.js";
import { enrichWhaleContext, observe, type ObserveOptions } from "./observe.js";
import { readSpotHoldings } from "./spotHoldings.js";
import {
  buildDailyRiskBudget,
  buildFuturesCapacity,
  buildSystemPrompt,
  buildUserPrompt,
} from "./prompt.js";
import { parseDecision } from "./decision.js";
import {
  validateAction,
  isRiskIncreasingAction,
  DecisionContext,
  pmEventKey,
  pmCoinHorizonOf,
  pmReferenceMs,
  type PmCoinHorizon,
} from "./decisionValidator.js";
import { resolvePmRef } from "./resolvePm.js";
import { fetchQuote, executeAction } from "./act.js";
import {
  executionOutcome,
  exitOutcomeMetadata,
} from "./futuresCloseOutcome.js";
import { makeDecisionId, makeTrace, exportRunEvidence } from "./runEvidence.js";
import {
  rollDay,
  checkKillSwitch,
  saveState,
  isPermanentModelError,
  isAuthFailureSkip,
  PERMANENT_MODEL_ERROR_THRESHOLD,
  AUTH_FAILURE_THRESHOLD,
} from "./state.js";
import { asObj, asNum, asStr } from "./extract.js";
import { parseCadenceMs, sleep } from "./util.js";
import { buildObservationReceipt } from "./observationReceipt.js";
import {
  buildDecisionInputRecord,
  sanitizeDecisionInputRecord,
  unavailableDecisionInputRecord,
  type DecisionInputCapture,
  type DecisionInputRecord,
} from "./decisionReceipt.js";
import {
  attachTheses,
  bindThesis,
  NO_SUMMARY_STATED,
  forgetThesis,
  rememberThesis,
  thesisExits,
  thesisKey,
} from "./thesis.js";
import { type OpenTradeRisk, runsAlone } from "./openTradeRule.js";

export interface RunnerDeps {
  client: CoinRithmClient;
  provider: Provider;
  spec: AgentSpec;
  mergedProse: string;
  state: RunState;
  live: boolean;
  stateFile?: string;
  log?: (line: string) => void;
  /** Optional private storage hook. Its failure never changes cycle execution. */
  onDecisionInputRecord?: (record: DecisionInputRecord) => void;
  /** Hosted shared-pool admission only; protective checks still run every cycle. */
  minModelIntervalSeconds?: number;
  /** Opt-in hosted canary; changes presentation only, preserving all values. */
  compactPromptTables?: boolean;
  /** Observation overrides: the bench replay (bench.ts), and riskReadsV1 for
   *  hosted agents that keep the risk accounting they were deployed with. */
  observeOptions?: ObserveOptions;
  /** Ask the model exactly what runner versions up to 0.7.21 asked: the same
   *  prompt text, decision contract and reads. The hosted scheduler sets it for
   *  agents whose owner has not accepted the corrected prompt. */
  promptV1?: boolean;
  /** Only house agents write their thesis summary for public display.
   *  Other runners keep the explicit public rationale by default. */
  publishHouseCall?: boolean;
}

// Independent-forecast kill-switch. Default ON: the fleet elicits + submits its
// OWN forecastProbability on PM opens. Set HOUSE_AGENT_FORECAST_ENABLED to
// "false"/"0"/"no"/"off" to ship pm/open requests WITHOUT the field, byte-identical
// to pre-forecast behavior (prompt extension also drops out). Read at CALL TIME
// (not module-load) so a process env / a test can toggle it without re-import.
export function houseAgentForecastEnabled(): boolean {
  const v = (process.env.HOUSE_AGENT_FORECAST_ENABLED ?? "")
    .trim()
    .toLowerCase();
  return !["false", "0", "no", "off"].includes(v);
}

// Opportunity-capture kill-switch. Default ON: the runner reports the NON-opened
// opportunities the trade paths cannot see — the model ABSTAINING while PM markets
// were listed, forecasting WITHOUT trading (forecast_only), or a validated pm_open
// whose quote EXPIRED at act time (quote_expired) — so the public evaluation is not
// selection-biased toward opened trades. Mirrors the backend env name; set
// AGENT_OPPORTUNITY_CAPTURE_ENABLED to "false"/"0"/"no"/"off" to disable. Read at
// CALL TIME so a process env / a test can toggle it without re-import. Only ever
// posts on a LIVE cycle (dry-run never writes), at most ONCE per cycle.
export function agentOpportunityCaptureEnabled(): boolean {
  const v = (process.env.AGENT_OPPORTUNITY_CAPTURE_ENABLED ?? "")
    .trim()
    .toLowerCase();
  return !["false", "0", "no", "off"].includes(v);
}

// The runner's SELF-REPORTED runtime kind. This is the npm coinrithm-agent runner,
// so the honest default is "self_host_runner". When the house scheduler spawns the
// runner it may set COINRITHM_RUNTIME_KIND=hosted_scheduler — a purely DESCRIPTIVE
// label that carries NO trust (the backend forces providerVerified=false for every
// keyed caller regardless), so it can never be used to fake verification. Any
// unrecognized value falls back to self_host_runner.
export function runnerRuntimeKind(): ProvenanceReport["runtimeKind"] {
  const v = (process.env.COINRITHM_RUNTIME_KIND ?? "").trim().toLowerCase();
  return v === "hosted_scheduler" ? "hosted_scheduler" : "self_host_runner";
}

// Build the runner's REAL provenance from what it honestly knows: its runtime kind,
// the published package version (read from package.json via version.ts), and the
// self-reported model provider/name from the resolved agent spec. Everything the
// runner cannot truthfully attest (bundle/skill/prompt/config hashes, evidence refs)
// is OMITTED — absent > fabricated. Sending this block makes the artifact v2; the
// server still stamps the policy versions + providerVerified itself.
export function buildRunnerProvenance(spec: AgentSpec): ProvenanceReport {
  const prov: ProvenanceReport = {
    runtimeKind: runnerRuntimeKind(),
    packageVersion: COINRITHM_API.mcpVersion,
  };
  if (spec.model?.provider) prov.modelProvider = spec.model.provider;
  if (spec.model?.name) prov.modelName = spec.model.name;
  return prov;
}

// Clamp a model-proposed forecast to the backend's exclusive (0,100) rail as a
// whole-or-one-decimal value in [1,99]. Returns undefined for missing / null /
// NaN / non-finite input (absent > fake — the trade proceeds WITHOUT the field;
// the value is NEVER defaulted to the market price / entryProbability). The
// decision parser already tolerates non-numeric model output down to undefined,
// so this mainly enforces the numeric range.
export function sanitizeForecastProbability(raw: unknown): number | undefined {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return undefined;
  const clamped = Math.min(99, Math.max(1, raw));
  return Math.round(clamped * 10) / 10; // one-decimal precision
}

// A stable idempotency-key component per distinct intent (so a lost response
// replays rather than re-trades, but a genuinely new intent gets a new key).
function intentKeyOf(action: ProposedAction): string {
  if (action.type === "futures_open") {
    return `open:${action.symbol.toUpperCase()}:${action.side}:${action.leverage}:${action.marginMusd}`;
  }
  if (action.type === "futures_close") {
    return `close:${action.positionId}:${action.fraction ?? "full"}`;
  }
  if (action.type === "futures_set_sltp") {
    return `sltp:${action.positionId}`;
  }
  if (action.type === "spot_order") {
    return `spot:${action.symbol.toUpperCase()}:${action.side}:${action.orderType}:${action.quantity}:${action.limitPrice ?? ""}:${action.stopPrice ?? ""}`;
  }
  if (action.type === "spot_cancel") {
    return `cancel:${action.orderId}`;
  }
  if (action.type === "pm_open") {
    return `pm:${action.source.toLowerCase()}:${action.slug.toLowerCase()}:${action.outcomeExternalMarketId}:${action.stakeMusd}`;
  }
  return "other"; // unreachable: every action type is handled above
}

// Estimated cash a successful action consumes (for the running-cash guard):
// futures margin, spot buy notional, or a PM stake. Closes/cancels/sells free
// cash or are neutral, so they consume nothing here. Spot buys use the SAME
// `spotBuyCost` helper the validator gates on, so the gate and this decrement
// never diverge. The `?? 0` is unreachable for an EXECUTED buy: the validator
// fails closed (missing_quote_price) on any buy whose cost can't be sized, so
// nothing with an undefined cost ever reaches execution to be decremented.
function cashConsumed(action: ProposedAction, quote?: QuoteEvidence): number {
  if (action.type === "futures_open") return action.marginMusd;
  if (action.type === "pm_open") return action.stakeMusd;
  if (action.type === "spot_order" && action.side === "buy") {
    return spotBuyCost(action, quote) ?? 0;
  }
  return 0;
}

// Orienting a take-profit relative to side + mark is deterministic arithmetic —
// the runner should OWN it, not trust a weak model to compute it (the same reason
// pmN offloads the long-id copy). When a futures_open's takeProfitPrice is missing
// or on the WRONG side (long TP <= mark / short TP >= mark), the server rejects the
// WHOLE open (take_profit_not_*_mark) — the position never opens, so the model
// can't "let winners run". Here we substitute a sensible R:R target off the stop so
// the open succeeds with a valid TP. Only fires when a usable stop is present (so
// risk is computable) and the TP is missing/wrong-side, or (capital policy only,
// owner GO 2026-10-08) on the right side but inside the agent's own reward:risk
// floor, where it is widened to the floor and never narrowed. Any other correct
// TP is left untouched. Systemic fix for the whole free-tier 8B/instruct fleet.
// With risk.targetR the target is never the model's: it is that multiple of the
// distance to the stop, and the floor, which judges the model's targets, rests.
const DEFAULT_TP_RR = 1.5; // reward:risk of the substituted take-profit
export function repairFuturesTakeProfit(
  action: ProposedAction,
  quote?: QuoteEvidence,
  capitalMinimumRewardRisk?: number,
  targetR?: number,
): {
  action: ProposedAction;
  repaired: boolean;
  reason?: TakeProfitRepair["reason"];
  /** A short with its stop so far away that the target would be below zero. */
  outOfReach?: true;
} {
  if (action.type !== "futures_open") return { action, repaired: false };
  const entry = quote?.entryPrice;
  const sl = action.stopLossPrice;
  if (typeof entry !== "number" || !Number.isFinite(entry) || entry <= 0)
    return { action, repaired: false };
  if (typeof sl !== "number" || !Number.isFinite(sl) || sl <= 0)
    return { action, repaired: false };
  const isLong = action.side === "long";
  // Stop must be on the correct side to imply a positive risk distance; if it
  // isn't, leave the action for the validator to reject (don't fabricate).
  const risk = isLong ? entry - sl : sl - entry;
  if (targetR !== undefined && risk > 0) {
    const own = entry + (isLong ? 1 : -1) * targetR * risk;
    return own > 0
      ? {
          action: { ...action, takeProfitPrice: own },
          repaired: true,
          reason: "own_multiple",
        }
      : { action, repaired: false, outOfReach: true };
  }
  const tp = action.takeProfitPrice;
  const tpValid =
    typeof tp === "number" &&
    Number.isFinite(tp) &&
    tp > 0 &&
    (isLong ? tp > entry : tp < entry);
  // A correct-side TP is only revisited against the agent's own capital R:R
  // floor (owner GO 2026-10-08: widen a too-close target instead of refusing
  // the trade; 114 capital_quote_reward_risk_too_low refusals in 10 h).
  if (tpValid && capitalMinimumRewardRisk === undefined)
    return { action, repaired: false };
  if (!(risk > 0)) return { action, repaired: false };
  let target = isLong
    ? entry + DEFAULT_TP_RR * risk
    : entry - DEFAULT_TP_RR * risk;
  if (capitalMinimumRewardRisk !== undefined) {
    const bps = quote?.futuresFeeBps,
      entryFee = quote?.estimatedEntryFeeMusd;
    if (
      typeof bps !== "number" ||
      !Number.isFinite(bps) ||
      bps < 0 ||
      typeof entryFee !== "number" ||
      !Number.isFinite(entryFee) ||
      entryFee < 0
    )
      return { action, repaired: false };
    const notional = action.marginMusd * action.leverage;
    const fee = bps / 10_000;
    // Fail closed on economics that cannot yield a finite target.
    if (!(Number.isFinite(notional) && notional > 0) || !(fee < 1))
      return { action, repaired: false };
    const stopRisk =
      (notional * risk) / entry + entryFee + ((notional * sl) / entry) * fee;
    const required = (capitalMinimumRewardRisk + 1e-8) * stopRisk;
    target = isLong
      ? (entry * (notional + entryFee + required)) / (notional * (1 - fee))
      : (entry * (notional - entryFee - required)) / (notional * (1 + fee));
  }
  if (!Number.isFinite(target) || !(target > 0))
    return { action, repaired: false };
  // Widen only: a valid TP at or beyond the floor is the model's choice.
  if (tpValid && (isLong ? (tp as number) >= target : (tp as number) <= target))
    return { action, repaired: false };
  const reason: TakeProfitRepair["reason"] = tpValid
    ? "below_reward_risk_floor"
    : typeof tp === "number" && Number.isFinite(tp) && tp > 0
      ? "wrong_side"
      : "missing";
  return {
    action: { ...action, takeProfitPrice: target },
    repaired: true,
    reason,
  };
}

// One-line, human-readable summary of an executed action for the agent's journal
// (slice-3 memory). Compact so a few entries cost almost nothing in the prompt.
// The thesis an open was made on, kept in the journal so next cycle's manage
// step remembers WHY the position exists (slice 2).
function thesisTail(t?: Thesis): string {
  return t ? ` on thesis: ${t.summary.slice(0, 70)}` : "";
}

/** What the model tried, for its own rejection feedback (not a completed move). */
function describeAttempt(a: ProposedAction): string {
  switch (a.type) {
    case "futures_open":
      return `futures_open ${a.side} ${a.symbol}`;
    case "futures_close":
      return `futures_close pos#${a.positionId}`;
    case "futures_set_sltp":
      return `futures_set_sltp pos#${a.positionId} (stopLossPrice ${a.stopLossPrice ?? "unchanged"}, takeProfitPrice ${a.takeProfitPrice ?? "unchanged"})`;
    case "spot_order":
      return `spot_order ${a.side} ${a.symbol}`;
    case "spot_cancel":
      return `spot_cancel order#${a.orderId}`;
    case "pm_open":
      return `pm_open ${a.ref ?? a.slug}`;
  }
}

export const LAST_REJECTIONS_MAX = 5;
const REJECTION_REASON_MAX = 200;

/**
 * Pure: the rejected actions of one validated decision, newest decision only,
 * for the next prompt. Undefined when nothing was rejected, so a fixed
 * mistake drops out at once.
 */
export function lastRejectionsOf(
  planned: readonly PlannedAction[],
  at: string,
): LastRejection[] | undefined {
  const rejected = planned.filter((p) => !p.accepted && p.code);
  if (rejected.length === 0) return undefined;
  return rejected.slice(0, LAST_REJECTIONS_MAX).map((p) => ({
    at,
    action: describeAttempt(p.action),
    code: p.code as string,
    ...(p.reason
      ? {
          reason: p.reason
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, REJECTION_REASON_MAX),
        }
      : {}),
  }));
}

function summarizeAction(a: ProposedAction): string {
  switch (a.type) {
    case "futures_open":
      return `opened ${a.side} ${a.symbol} (x${a.leverage}, ${a.marginMusd}mUSD)${thesisTail(a.thesis)}`;
    case "futures_close":
      return `closed pos#${a.positionId}`;
    case "futures_set_sltp":
      return `trailed stop on pos#${a.positionId}`;
    case "spot_order":
      return `${a.side} ${a.symbol} (${a.orderType})${thesisTail(a.thesis)}`;
    case "spot_cancel":
      return `cancelled order#${a.orderId}`;
    case "pm_open":
      return `bet PM ${a.slug} ${a.stakeMusd}mUSD${thesisTail(a.thesis)}`;
  }
}

// Bind the thesis a successful open was made on to the position the server
// returned ({ position: { id, entryPrice | entryProbability, side, openedAt } }
// on both /futures/open and /pm/open, probed 2026-09-02). Returns the key even
// when the model stated no thesis so the caller can log the gap. Spot orders
// carry no position id, so a spot thesis is parsed but never bound.
function bindOpenedThesis(
  action: Extract<ProposedAction, { type: "futures_open" | "pm_open" }>,
  responseData: unknown,
  asOf: string,
  quote?: QuoteEvidence,
  stopFloor?: (entryPrice: number | undefined) => number | undefined,
  risk?: OpenTradeRisk,
): { key?: string; bound?: ReturnType<typeof bindThesis> } {
  const pos = asObj(asObj(responseData).position);
  const id = asNum(pos.id);
  if (id == null) return {};
  const key = thesisKey(action.type === "futures_open" ? "futures" : "pm", id);
  const alone =
    action.type === "futures_open" &&
    runsAlone(risk, { ...action, venue: "futures" });
  // Such a trade gets its time limit even when the model stated no thesis.
  const thesis =
    action.thesis ??
    (alone ? { summary: NO_SUMMARY_STATED, invalidation: {} } : undefined);
  if (!thesis) return { key };
  const openedAt = asStr(pos.openedAt) ?? asOf;
  if (action.type === "futures_open") {
    const entryPrice = asNum(pos.entryPrice) ?? quote?.entryPrice;
    return {
      key,
      bound: bindThesis({
        thesis,
        venue: "futures",
        positionId: id,
        openedAt,
        side: action.side,
        symbol: action.symbol.toUpperCase(),
        entryPrice,
        minDistancePct: stopFloor?.(entryPrice),
        runsAlone: alone,
      }),
    };
  }
  return {
    key,
    bound: bindThesis({
      thesis,
      venue: "pm",
      positionId: id,
      openedAt,
      side: asStr(pos.side) ?? "yes",
      source: action.source,
      slug: action.slug,
      outcomeExternalMarketId: action.outcomeExternalMarketId,
      entryProbability: asNum(pos.entryProbability),
    }),
  };
}

// Tokens that identify the MARKET an action is on, for checking a rationale is
// actually about it. close/sltp/cancel reference a position/order id (not a market
// name) so they return none and keep their position-management rationale as-is.
function actionMarketTokens(a: ProposedAction): string[] {
  switch (a.type) {
    case "futures_open":
    case "spot_order":
      return [a.symbol, baseSymbol(a.symbol)];
    case "pm_open":
      return [a.source, ...a.slug.split("-").filter((w) => w.length >= 4)];
    default:
      return [];
  }
}

// Does the decision rationale plausibly name this action's market? Lenient: any
// market token present counts. An empty token set (close/sltp/cancel) returns true.
function rationaleMatchesAction(rationale: string, a: ProposedAction): boolean {
  const toks = actionMarketTokens(a).filter((t) => t && t.length >= 2);
  if (toks.length === 0) return true;
  const lower = rationale.toLowerCase();
  return toks.some((t) => lower.includes(t.toLowerCase()));
}

/**
 * The call an open is made on: the one line about exactly this trade, which house
 * agents write for a reader (price, reason, stop, target). It goes out as the
 * trade's public "why" before any other text.
 */
export function statedCall(a: ProposedAction): string | undefined {
  const summary = isOpenAction(a) ? a.thesis?.summary : undefined;
  return summary === NO_SUMMARY_STATED ? undefined : summary;
}

// The per-trade "why" shown on the Arena floor, kept HONEST about the market it's
// on. Prefer the model's per-action summary. Else the decision-level rationale —
// but a MULTI-action decision commits that rationale to its PRIMARY idea, which can
// contradict a secondary action's market ("reasoning didn't match the selected
// market"), so attach it only when it names this action's market; otherwise a
// faithful one-line summary of the move. A single-action decision's rationale IS
// about that action, so it is always kept (the common case, unchanged).
export function rationaleForAction(
  a: ProposedAction,
  decisionRationale: string | undefined,
  perActionSummary: string | undefined,
  totalActions: number,
): string | undefined {
  const perAction = perActionSummary?.trim();
  if (perAction) return perAction;
  if (!decisionRationale) return summarizeAction(a);
  if (totalActions <= 1) return decisionRationale;
  return rationaleMatchesAction(decisionRationale, a)
    ? decisionRationale
    : summarizeAction(a);
}

// A market's current probability (stored 0..1) as whole percentage POINTS (0..100),
// the basis the opportunity/decision record uses. undefined when not reported.
function marketPct(prob: number | undefined): number | undefined {
  return typeof prob === "number" && Number.isFinite(prob)
    ? Math.round(prob * 100)
    : undefined;
}

// Find the discovered market matching a resolved pm_open triple (case-insensitive
// source/slug, exact outcome id) — for the observed market probability.
function findPmMarket(
  pmMarkets: PmMarket[],
  ref: { source?: string; slug?: string; outcomeExternalMarketId?: string },
): PmMarket | undefined {
  return pmMarkets.find(
    (m) =>
      (m.source ?? "").toLowerCase() === (ref.source ?? "").toLowerCase() &&
      (m.slug ?? "").toLowerCase() === (ref.slug ?? "").toLowerCase() &&
      m.outcomeExternalMarketId === ref.outcomeExternalMarketId,
  );
}

// Build the NON-opened opportunity for a MODEL-SKIP cycle, or null when there is no
// PM universe to report on. The top listed market is the subject and the universe
// breadth rides in universeSize so ONE post captures the whole cohort (never one
// per market). A pm_open the model listed WITH a usable forecast makes it
// forecast_only (it produced a probability but chose not to trade); otherwise it is
// a plain abstention. NEVER defaults the forecast to the market price.
//
// NOTE: parseDecision() clears a pure `skip` decision's actions to [] (an act with
// actions goes down the act path instead), so in the live runner this yields
// `abstained`. The forecast_only rule is exercised whenever a decision reaches here
// WITH surviving actions (kept faithful to the capture spec + future-proof; covered
// directly by the unit test).
export function buildSkipOpportunity(
  decision: Decision,
  pmMarkets: PmMarket[],
  forecastEnabled: boolean,
): PostedOpportunity | null {
  if (pmMarkets.length === 0) return null;
  const universeSize = pmMarkets.length;
  const reasonCode = decision.reason?.trim() || undefined;

  const pmAction = decision.actions.find(
    (a): a is Extract<ProposedAction, { type: "pm_open" }> =>
      a.type === "pm_open",
  );
  if (forecastEnabled && pmAction) {
    const fc = sanitizeForecastProbability(pmAction.forecastProbability);
    if (fc != null) {
      // Resolve the forecasted market for an honest subject; fall back to the top
      // listed market when the ref can't be resolved (still a valid forecast_only).
      const resolved = resolvePmRef(pmAction, pmMarkets);
      const subject =
        (resolved.ok ? findPmMarket(pmMarkets, resolved.action) : undefined) ??
        pmMarkets[0];
      return {
        kind: "forecast_only",
        source: subject.source,
        slug: subject.slug,
        outcomeExternalMarketId: subject.outcomeExternalMarketId,
        universeSize,
        forecastProbability: fc,
        marketProbability: marketPct(subject.probability),
        reasonCode,
      };
    }
  }

  const top = pmMarkets[0];
  return {
    kind: "abstained",
    source: top.source,
    slug: top.slug,
    outcomeExternalMarketId: top.outcomeExternalMarketId,
    universeSize,
    marketProbability: marketPct(top.probability),
    reasonCode,
  };
}

// A validated pm_open that FAILED at act with quote-expiry semantics — the server
// rejected the open with a 422 mock_entry_blocked, i.e. the eligibility/quality/
// pricing state moved between the quote the runner validated and the act, so the
// quote it acted on had effectively expired. Distinct from a risk/balance 422
// (insufficient_balance), which is not a quote-expiry.
function isQuoteExpiredResult(status: number, data: unknown): boolean {
  if (status !== 422) return false;
  const d = asObj(data);
  return asStr(d.error) === "mock_entry_blocked";
}

// Joined server block reasons (reasonCode) for a quote_expired opportunity.
function blockReasonsOf(data: unknown): string | undefined {
  const d = asObj(data);
  const reasons = Array.isArray(d.blockReasons)
    ? (d.blockReasons as unknown[]).map(String).filter((s) => s.length > 0)
    : [];
  return reasons.length > 0 ? reasons.join(",") : undefined;
}

/** The time a second question may take, and the longest first one before it. */
const SECOND_QUESTION_MS = 60_000;

type Usage = NonNullable<CycleResult["providerUsage"]>;
/** What the provider reported for both calls of one cycle. */
function addUsage(first: Usage | undefined, second: Usage): Usage {
  const sum: Usage = { ...second };
  for (const [key, value] of Object.entries(first ?? {}) as Array<
    [keyof Usage, number | undefined]
  >)
    if (value !== undefined) sum[key] = (sum[key] ?? 0) + value;
  return sum;
}

export async function runCycle(deps: RunnerDeps): Promise<CycleResult> {
  let record = unavailableDecisionInputRecord();
  const capture = (input: DecisionInputCapture): void => {
    try {
      record =
        sanitizeDecisionInputRecord(buildDecisionInputRecord(input)) ??
        unavailableDecisionInputRecord();
    } catch {
      record = unavailableDecisionInputRecord();
    }
  };
  const notify = (): void => {
    try {
      void Promise.resolve(
        deps.onDecisionInputRecord?.(
          JSON.parse(JSON.stringify(record)) as DecisionInputRecord,
        ),
      ).catch(() => {});
    } catch {
      /* private evidence must not change inference or execution */
    }
  };
  try {
    const result = await runCycleCore(deps, capture);
    record.outcome = "returned";
    // Non-enumerable on purpose: CLI data/results JSON and object spreads must
    // not accidentally expose this private account/position snapshot.
    Object.defineProperty(result, "decisionInputRecord", {
      value: record,
      enumerable: false,
    });
    notify();
    return result;
  } catch (error) {
    record.outcome = "runtime_error";
    record.omissions.push("runtime_exception_after_snapshot");
    notify();
    throw error;
  }
}

async function runCycleCore(
  deps: RunnerDeps,
  capture: (input: DecisionInputCapture) => void,
): Promise<CycleResult> {
  const { client, provider, spec, mergedProse, state, live, stateFile } = deps;
  const log = deps.log ?? (() => {});
  // One flag read per cycle governs BOTH the prompt extension and the submission,
  // so they can never diverge (prompt asks for it iff we would submit it).
  const forecastEnabled = houseAgentForecastEnabled();
  // The runner's REAL provenance for this cycle (runtime kind + package version +
  // self-reported model). Attached to every durable-artifact write (pm_open,
  // opportunity) so the artifact records WHAT RAN. Constant per cycle.
  const provenance = buildRunnerProvenance(spec);
  state.cyclesRun += 1;
  rollDay(state);
  // Old state did not identify which route failed. Carrying that count into
  // a replacement model can request a hold on its very first error.
  if (
    state.consecutivePermanentModelErrors &&
    !state.permanentModelErrorRoute
  ) {
    state.consecutivePermanentModelErrors = 0;
  }
  const runId = state.runId;
  const decisionId = makeDecisionId(state.cyclesRun);
  const captureBase = { runId, decisionId, spec, mergedProse, state };
  capture({ ...captureBase, phase: "before_observation" });

  // These exits happen before both provider invocation and action execution.
  // Record that known absence explicitly; missing metering means unknown to
  // audit consumers. Do not default later failures to zero: a call/write may
  // already have occurred by then.
  const preDecisionMeter = {
    llmCallMade: false,
    decisionType: "skip" as const,
    tokensIn: 0,
    tokensOut: 0,
    estimatedCostUsd: 0,
    writeAttempted: 0,
    writeAccepted: 0,
  };

  // Kill-switch pre-check: a disabled agent never observes, decides, or acts.
  const tripped = checkKillSwitch(spec, state);
  if (tripped) {
    state.disabled = true;
    state.disabledReason = tripped;
    saveState(stateFile, state);
    log(`disabled: ${tripped}`);
    return {
      decision: "skip",
      planned: [],
      disabled: true,
      disabledReason: tripped,
      live,
      ...preDecisionMeter,
    };
  }

  // Establish durable run identity before the first possible write. A process
  // killed before its first response must not restart with a new idempotency key.
  if (live) saveState(stateFile, state);
  const baseTrace = makeTrace(runId, decisionId, spec);

  const opportunities = createOpportunityReporter({
    client,
    spec,
    live,
    enabled: agentOpportunityCaptureEnabled(),
    runId,
    decisionId,
    provenance,
    baseTrace,
    log,
  });

  // OBSERVE
  const promptV1 = deps.promptV1 === true;
  const obs = await observe(client, spec, state, baseTrace, {
    ...deps.observeOptions,
    promptV1,
  });
  const observation = obs.observation;
  const nowMs = Date.now();
  // Slice 2: attach to each open position the thesis it was opened on (from
  // state.theses), evaluated for THIS cycle, and drop theses whose position is
  // gone. Before the receipt, so the hash covers exactly what the model sees.
  // PM theses are pruned only when the pm venue was actually read.
  const thesisMaint = attachTheses(observation, state, nowMs, {
    risk: spec.risk,
    prunePm: spec.venues.includes("pm"),
  });
  for (const key of thesisMaint.pruned)
    log(`thesis dropped: ${key} (position no longer open)`);
  let observationReceipt = buildObservationReceipt(observation);
  const preThesisObservationFingerprint = observationReceipt.observationHash;
  // Reads build the observation, so its hash cannot exist before they finish.
  // From this point every durable write carries the exact decision-input receipt.
  Object.assign(baseTrace, observationReceipt);
  reconcileObservation(state, obs);
  if (observation.riskReadIssue)
    log("risk read incomplete: " + observation.riskReadIssue);
  if (obs.tradeSync?.olderUnread)
    log(
      `more than one page of ${obs.tradeSync.olderUnread.join(", ")} results since the last poll: today is complete, older ones beyond the newest page are not in the session total`,
    );

  capture({
    ...captureBase,
    phase: "observed",
    observation,
    observationFingerprint: observationReceipt.observationHash,
    preThesisObservationFingerprint,
  });

  // Equity-aware drawdown: open mark-to-market losses trip the kill-switch too,
  // not only realized losses. Includes BOTH futures AND prediction-market books —
  // a PM-only agent (or one with a large PM stake) was previously invisible to the
  // drawdown stop, so a marking-down PM book could not trip it (P1b).
  const unrealized =
    observation.openPositions.reduce(
      (s, p) => s + (p.unrealizedPnlMusd ?? 0),
      0,
    ) +
    (observation.pmPositions ?? []).reduce(
      (s, p) => s + (p.unrealizedPnlMusd ?? 0),
      0,
    );
  if (
    spec.killSwitch.maxDrawdownMusd > 0 &&
    state.peakRealizedMusd - (state.realizedPnlMusd + unrealized) >=
      spec.killSwitch.maxDrawdownMusd
  ) {
    state.disabled = true;
    state.disabledReason = `equity drawdown >= ${spec.killSwitch.maxDrawdownMusd}`;
    saveState(stateFile, state);
    log(`disabled: ${state.disabledReason}`);
    return {
      decision: "skip",
      planned: [],
      disabled: true,
      disabledReason: state.disabledReason,
      live,
      ...preDecisionMeter,
      ...observationReceipt,
    };
  }

  if (obs.skip) {
    state.consecutiveRejectCycles += 1;
    // Permanent-failure classification: a revoked/invalid CoinRithm key
    // answers 401 deterministically — after the threshold, disable with the
    // machine-readable 'key_invalid' prefix the scheduler's self-heal exempts
    // (the old path revived such agents into ~1,500 guaranteed-dead
    // cycles/day). A transient rotation blip stays under the threshold.
    if (isAuthFailureSkip(obs.skip)) {
      state.consecutiveAuthFailures = (state.consecutiveAuthFailures ?? 0) + 1;
      if (state.consecutiveAuthFailures >= AUTH_FAILURE_THRESHOLD) {
        state.disabled = true;
        state.disabledReason = `key_invalid: CoinRithm key rejected (HTTP 401) on ${state.consecutiveAuthFailures} consecutive cycles`;
        saveState(stateFile, state);
        log(`disabled: ${state.disabledReason}`);
        return {
          decision: "skip",
          skipReason: obs.skip,
          planned: [],
          disabled: true,
          disabledReason: state.disabledReason,
          live,
          ...preDecisionMeter,
          ...observationReceipt,
        };
      }
    }
    saveState(stateFile, state);
    log(`skip: ${obs.skip}`);
    return {
      decision: "skip",
      skipReason: obs.skip,
      planned: [],
      live,
      ...preDecisionMeter,
      ...observationReceipt,
    };
  }
  // A full observation implies /me succeeded — the auth-failure streak is over.
  state.consecutiveAuthFailures = 0;

  // THESIS EXITS (slice 2, 2026-09-02): a futures position whose STATED
  // invalidation is breached (price level / time stop) is closed by the runner
  // now, before the model is asked anything: the exit the trade was designed
  // with, on top of the server-side stop-loss / take-profit. Runs only after
  // the kill-switch + drawdown checks above (a disabled agent never gets here)
  // and never widens a cap: a close is risk-reducing. Dry-run plans the exit
  // without writing. PM has no close endpoint, so an invalidated PM thesis is
  // surfaced to the model instead (do not add; let it settle).
  const exitPlanned: PlannedAction[] = [];
  const closedByThesis: number[] = [];
  for (const pos of thesisExits(observation)) {
    const why = pos.thesis?.invalidatedBy ?? "thesis invalidated";
    const label = `${pos.side ?? ""} ${pos.symbol ?? ""} pos#${pos.id}`.trim();
    const action: ProposedAction = {
      type: "futures_close",
      positionId: pos.id,
      rationaleSummary: `Thesis exit: ${why}`,
    };
    if (!live) {
      exitPlanned.push({
        action,
        accepted: true,
        code: "thesis_invalidated",
        reason: why,
        executed: false,
      });
      log(`DRY-RUN: would close ${label} (thesis exit: ${why})`);
      continue;
    }
    const intentKey = intentKeyOf(action);
    const seq = state.intentSeq[intentKey] ?? 0;
    const idem = `${runId}:${intentKey}:${seq}`;
    const trace = {
      ...makeTrace(runId, decisionId, spec, undefined, `Thesis exit: ${why}`),
      ...observationReceipt,
    };
    const r = await executeAction(
      client,
      action,
      observation,
      trace,
      idem,
      provenance,
      { pmMinEntryProbabilityPct: spec.risk.pmMinEntryProbabilityPct },
    );
    const outcome = executionOutcome(action, r);
    exitPlanned.push({
      action,
      accepted: true,
      code: "thesis_invalidated",
      reason: why,
      executed: outcome.executed,
      ...exitOutcomeMetadata(outcome),
      result: r.data,
    });
    if (outcome.newWrite) {
      state.intentSeq[intentKey] = seq + 1;
      state.writesToday += 1;
    }
    if (outcome.executed) {
      forgetThesis(state, thesisKey("futures", pos.id));
      closedByThesis.push(pos.id);
      if (!outcome.replayed)
        state.journal = [
          ...(state.journal ?? []),
          {
            at: observation.asOf,
            did: `thesis exit: closed ${label} (${why})`,
          },
        ].slice(-12);
    }
    log(
      `${outcome.executed ? "executed" : outcome.pending ? "pending" : "FAILED"} thesis exit on ${label} (HTTP ${r.status}): ${why}`,
    );
  }
  if (closedByThesis.length > 0) {
    // The model must see the book as it IS now: drop the closed positions,
    // re-scan setups (an exited symbol is no longer "held") and re-issue the
    // receipt over the observation the model actually decides on. The exit
    // traces above keep the pre-exit receipt they were decided on.
    observation.openPositions = observation.openPositions.filter(
      (p) => !closedByThesis.includes(p.id),
    );
    observation.setups = scanSetups(
      observation.watch,
      observation.openPositions,
      signalThresholdsOf(spec),
      { promptV1, canAdd: canAddToFutures(spec) },
    );
    observationReceipt = buildObservationReceipt(observation);
    Object.assign(baseTrace, observationReceipt);
  }

  // GATE (slice 2): only SPEND an LLM call when a deterministic trigger fires — a
  // flagged entry setup or an open position to manage. No trigger => a cheap
  // heartbeat (zero tokens). A heartbeat is neither a model reject nor a failure,
  // so it touches NO kill-switch counter; it just records the cheap cycle.
  const policy = spec.triggerPolicy ?? DEFAULT_TRIGGER_POLICY;
  // Once per candle: rest the coins already judged on their latest candle and
  // take their entry flags off the shortlist, so a call made for another coin,
  // a position or a prediction market does not reopen them.
  const resting = restingCoins(observation, state, policy);
  if (resting.length > 0) observation.restingCoins = resting;
  // Flags on a side the agent's own entry conditions forbid go the same way.
  const flags = allowedSetups(observation.setups, spec, observation).filter(
    (s) => s.held !== undefined || !resting.includes(baseSymbol(s.symbol)),
  );
  if (
    resting.length > 0 ||
    flags.length !== observation.setups.length ||
    flags.some(isRuleFlag)
  ) {
    observation.setups = flags;
    observationReceipt = buildObservationReceipt(observation);
    Object.assign(baseTrace, observationReceipt);
  }
  // Complete setups: say so, and do not ask the model about one there is no
  // room for. A spot buy needs no futures slot, but the same capital.
  const ruled = ruledSides(spec).length > 0;
  const { candidates, noRoom } = ruled
    ? entryCandidates(spec, observation)
    : { candidates: [], noRoom: [] };
  if (candidates.length > 0)
    log(
      `entry rule met: ${candidates.map((c) => `${c.symbol} ${c.side}`).join(", ")}`,
    );
  const refused = noRoom
    .map((n) => `${n.symbol} ${n.side} (${n.reason})`)
    .join(", ");
  if (noRoom.length > 0) {
    log(`entry rule met, but the trade cannot be opened: ${refused}`);
    const spot = spec.venues.includes("spot");
    const usable = observation.setups.filter((s) => {
      const blocked = isRuleFlag(s)
        ? noRoom.find((n) => n.symbol === s.symbol && n.side === s.bias)
        : undefined;
      return (
        !blocked ||
        (spot &&
          s.bias === "long" &&
          !blocked.reason.startsWith("capital_") &&
          blocked.reason !== OUTSIDE_MARKET)
      );
    });
    if (usable.length < observation.setups.length) {
      observation.setups = usable;
      observationReceipt = buildObservationReceipt(observation);
      Object.assign(baseTrace, observationReceipt);
    }
  }
  const gate = evaluateGate(observation, state, policy, nowMs, spec.risk);
  if (!gate.fire && noRoom.length > 0)
    gate.reason = `entry rule met, but the trade cannot be opened: ${refused}`;
  const minimumMs = Number.isFinite(deps.minModelIntervalSeconds)
    ? Math.max(0, deps.minModelIntervalSeconds ?? 0) * 1000
    : 0;
  if (
    gate.fire &&
    spec.model?.provider !== "mechanical" &&
    minimumMs > 0 &&
    state.lastLlmCallAt != null &&
    nowMs - state.lastLlmCallAt < minimumMs
  ) {
    gate.fire = false;
    gate.reason = `shared pool model interval (${Math.ceil(minimumMs / 1000)}s minimum)`;
  }
  const providerName = spec.model?.provider ?? "nvidia";
  if (!gate.fire) {
    capture({
      ...captureBase,
      phase: "decision_input",
      observation,
      observationFingerprint: observationReceipt.observationHash,
      preThesisObservationFingerprint,
    });
    saveState(stateFile, state);
    log(`gate: skip (${gate.reason})`);
    return {
      decision: "skip",
      skipReason: gate.reason,
      planned: exitPlanned,
      live,
      triggerCodes: gate.codes,
      llmCallMade: false,
      decisionType: "gate_skip",
      tokensIn: 0,
      tokensOut: 0,
      estimatedCostUsd: 0,
      writeAttempted: live ? exitPlanned.length : 0,
      writeAccepted: exitPlanned.filter((p) => p.writeRecorded ?? p.executed)
        .length,
      ...observationReceipt,
    };
  }
  if (
    providerName !== "mechanical" &&
    !promptV1 &&
    spec.venues.includes("spot")
  ) {
    Object.assign(
      observation,
      await readSpotHoldings(client, obs.portfolio, observation, baseTrace),
    );
    observationReceipt = buildObservationReceipt(observation);
    Object.assign(baseTrace, observationReceipt);
  }
  // Complete setups alone woke this cycle, so the question is about them only.
  // Prediction markets keep their own look at the agent's own interval.
  const entriesOnly =
    providerName !== "mechanical" &&
    candidates.length > 0 &&
    gate.codes.every((code) => code === "ENTRY_RULE") &&
    (observation.pmMarkets.length === 0 || pmCanWait(state, policy, nowMs));
  const withoutPm = spec.venues.filter((venue) => venue !== "pm");
  if (entriesOnly) {
    Object.assign(observation, entryView(spec, observation, candidates));
    observationReceipt = buildObservationReceipt(observation);
    Object.assign(baseTrace, observationReceipt);
  }
  if (
    providerName !== "mechanical" &&
    !entriesOnly &&
    spec.capabilities.includes("whale_context") &&
    spec.venues.includes("pm")
  ) {
    observation.whaleContext = await enrichWhaleContext(client, observation);
    observationReceipt = buildObservationReceipt(observation);
    Object.assign(baseTrace, observationReceipt);
  }
  capture({
    ...captureBase,
    phase: "decision_input",
    observation,
    observationFingerprint: observationReceipt.observationHash,
    preThesisObservationFingerprint,
  });
  // DECIDE. Two paths share the same downstream validate+act loop:
  //   • mechanical benchmark agents (provider "mechanical") compute the decision
  //     deterministically from the observation — no prompt, no model call, no
  //     inference cost. They never touch the LLM budget/debounce (noteLlmCall).
  //   • every other agent asks its BYO model.
  let decision: Decision;
  let meter: {
    triggerCodes: string[];
    llmCallMade: boolean;
    tokensIn: number;
    tokensOut: number;
    estimatedCostUsd: number;
    effectiveProvider?: string;
    effectiveModel?: string;
    routeReason?: string;
    routeAttempts?: NonNullable<CycleResult["routeAttempts"]>;
    providerUsage?: CycleResult["providerUsage"];
  };
  if (providerName === "mechanical") {
    const mech = decideMechanical({
      strategy: spec.model?.name ?? "",
      observation,
      dateKey: state.dayKey,
    });
    for (const l of mech.log) log(l);
    decision = mech.decision;
    state.consecutiveModelFailures = 0;
    // Zero-cost cycle: a mechanical decision made no LLM call.
    meter = {
      triggerCodes: gate.codes,
      llmCallMade: false,
      tokensIn: 0,
      tokensOut: 0,
      estimatedCostUsd: 0,
    };
  } else {
    const futuresCapacity = spec.venues.includes("futures")
      ? buildFuturesCapacity(spec, observation)
      : undefined;
    // One exclusion drives both the textual action menu and transport schema.
    // It is a proposal hint only; parsing and validation stay unchanged.
    const capacitySpent =
      futuresCapacity !== undefined &&
      (futuresCapacity.slotsLeft === 0 ||
        futuresCapacity.marginHeadroomMusd <= 0);
    const actionAvailability = capacitySpent
      ? { excludeActionTypes: ["futures_open"] as const }
      : {};
    const venues = entriesOnly ? withoutPm : spec.venues;
    const system = buildSystemPrompt({ ...spec, venues }, mergedProse, {
      includeForecast: forecastEnabled,
      promptV1,
      ...actionAvailability,
    });
    const userOptions = {
      promptV1,
      venues,
      requireStopLoss: spec.risk.requireStopLoss,
      ...(hasStopFloor(spec.risk) ? { stopFloor: spec.risk } : {}),
      ...(spec.risk.holdToStopOrTarget === true
        ? { openTrades: spec.risk }
        : {}),
      ...(ruled
        ? {
            entryRule: { candidates, whole: fullyRuled(spec) },
          }
        : {}),
      ...(spec.risk.targetR !== undefined
        ? { targetR: spec.risk.targetR }
        : {}),
      dailyRiskBudget: buildDailyRiskBudget(spec, state),
      ...(state.lastRejections ? { lastRejections: state.lastRejections } : {}),
      ...(usesCapitalSizing(spec) ? { capitalSizing: spec.capitalSizing } : {}),
      ...(futuresCapacity ? { futuresCapacity } : {}),
      ...actionAvailability,
    };
    const user = buildUserPrompt(observation, state.journal, userOptions);
    const compactUser = deps.compactPromptTables
      ? buildUserPrompt(observation, state.journal, {
          ...userOptions,
          compactTables: true,
        })
      : undefined;
    const tokensInEst = Math.round((system.length + user.length) / 4);
    // Prompt-size + trigger visibility in the live terminal.
    log(
      `prompt ~${tokensInEst} tok ` +
        `(pm ${observation.pmMarkets.length}, trades ${observation.newClosedTrades.length}, watch ${observation.watch.length}, setups ${observation.setups.length}, triggers ${gate.codes.join("|") || "none"})`,
    );
    // With either futures cap spent, a schema-enforcing route is not offered
    // futures_open at all. Other routes can still propose it; the validator
    // rejects it there exactly as before.
    if (capacitySpent) {
      log(
        `futures capacity spent (slotsLeft ${futuresCapacity.slotsLeft}, marginHeadroomMusd ${futuresCapacity.marginHeadroomMusd}): futures_open withheld from schema-enforcing routes`,
      );
    }
    // Opt-in (spec.constrainPositionIds === true): a schema-enforcing route may
    // only name the futures positions this observation shows as open. The
    // prompt is untouched, and the validator below still rejects any other id.
    const positionIdLimit: { allowedPositionIds?: number[] } =
      spec.constrainPositionIds === true && spec.venues.includes("futures")
        ? {
            allowedPositionIds: observation.openPositions
              .filter((p) => p.venue === "futures")
              .map((p) => p.id),
          }
        : {};
    if (positionIdLimit.allowedPositionIds) {
      log(
        `position ids limited to [${positionIdLimit.allowedPositionIds.join(", ")}] on schema-enforcing routes`,
      );
    }
    const ownLimit = chosenDecisionMaxTokens(spec);
    // One entry takes about 150 tokens. More than four on one candle would be
    // cut off at the default 1024, so the runner asks for more room itself.
    const maxTokens =
      ownLimit ??
      (candidates.length > 4
        ? chosenDecisionMaxTokens({ ...spec, decisionMaxTokens: 2_048 })
        : undefined);
    if (maxTokens !== undefined)
      log(
        `answer limit ${maxTokens} tokens (${ownLimit === undefined ? "many entry candidates" : "own setting"})`,
      );
    const question = {
      system,
      user,
      ...(maxTokens !== undefined ? { maxTokens } : {}),
      ...(compactUser && compactUser !== user ? { compactUser } : {}),
      ...(promptV1 ? { promptV1 } : {}),
      ...actionAvailability,
      ...positionIdLimit,
    };
    const askedAt = Date.now();
    const askedBefore = state.lastLlmCallAt;
    const res = await provider.decide(question);
    const route = res.route;
    const actualCallMade = route
      ? route.attempts.some((attempt) => attempt.outcome !== "deferred")
      : res.ok || !res.deferred;
    // Capacity deferral made no provider call, so it must not consume the
    // runner's debounce/LLM budget or delay recovery after capacity returns.
    if (actualCallMade) {
      noteLlmCall(state, gate.codes, nowMs);
      if (!entriesOnly) delete state.pmLookedAt;
      else if (spec.venues.includes("pm"))
        state.pmLookedAt ??= askedBefore ?? 0;
    }
    const effectiveProvider = actualCallMade
      ? (route?.effectiveProvider ?? providerName)
      : undefined;
    // Metering: prefer provider-reported usage; fall back to a chars/4 estimate.
    const tokensIn = !actualCallMade
      ? 0
      : (res.usage?.promptTokens ?? tokensInEst);
    const tokensOut = !actualCallMade
      ? 0
      : (res.usage?.completionTokens ??
        (res.ok ? Math.round(res.text.length / 4) : 0));
    const estimatedCostUsd = estimateCostUsd(
      effectiveProvider ?? providerName,
      tokensIn,
      tokensOut,
    );
    meter = {
      triggerCodes: gate.codes,
      llmCallMade: actualCallMade,
      tokensIn,
      tokensOut,
      estimatedCostUsd,
      effectiveProvider,
      effectiveModel: actualCallMade
        ? (route?.effectiveModel ?? spec.model?.name)
        : undefined,
      // Direct is not necessarily BYO: the self-host runner and a non-routed
      // hosted shared provider use this same path. Attribute only actual calls.
      routeReason:
        route?.reason ?? (actualCallMade ? "configured_direct" : undefined),
      routeAttempts: route?.attempts,
      // Provider-reported usage only, never the estimate above.
      ...(actualCallMade && res.usage ? { providerUsage: res.usage } : {}),
    };
    if (!res.ok) {
      // Upstream 429s are expected provider backpressure, not evidence that the
      // model is broken. A routed/BYO call may have reached the provider (so we
      // retain the exact attempted model + usage receipt) and still finish with
      // only capacity failures. Treat that exactly like a local capacity defer:
      // no action, no fallback invented here, and no model-failure streak that
      // could stop an otherwise healthy agent after repeated quota pressure.
      const capacityOnlyFailure =
        (!route && classifyProviderFailure(res) === "capacity") ||
        (!!route?.attempts?.length &&
          route.attempts.every(
            (attempt) => attempt.failureClass === "capacity",
          ));
      if (res.deferred || !actualCallMade || capacityOnlyFailure) {
        saveState(stateFile, state);
        log(`capacity deferred: ${res.error}`);
        return {
          decision: "skip",
          skipReason: actualCallMade
            ? "provider rate-limited; retry next cycle"
            : res.error === "shared pool owner budget unavailable"
              ? "shared pool owner budget deferred"
              : "provider capacity deferred",
          planned: exitPlanned,
          modelFailed: false,
          live,
          ...meter,
          decisionType: "gate_skip",
          writeAttempted: 0,
          writeAccepted: 0,
          ...observationReceipt,
        };
      }
      // Permanent-failure classification: a 404/410/model_not_found is a
      // DECOMMISSIONED or misconfigured model that will fail every cycle
      // until something changes (live-measured 2026-08-26: NVIDIA EOL'd the
      // whole Llama 3.x line and 35 agents died on the old disable path).
      // Reliability slice 1: this class must NEVER disable the agent —
      // provider failures are the PLATFORM's problem, not the user's. Three
      // consecutive occurrences (rules out a routing fluke) now emit a
      // providerHold: hosted, the scheduler folds holds into a fleet-wide
      // (provider, model) circuit that skip-claims matching agents with
      // backoff probes; self-host, the runner simply keeps retrying each
      // cadence and recovers the moment the provider does. Disables remain
      // for what deserves them: revoked credentials, drawdown, kill-switch,
      // user action. Transient errors reset the permanent streak.
      if (isPermanentModelError(res.error)) {
        // The router retains the last non-capacity failure even when a later
        // fallback returns 429. Its effective route still describes the last
        // actual call for metering, not necessarily the error returned here.
        const failureAttempt = route?.attempts
          .slice()
          .reverse()
          .find(
            (attempt) =>
              attempt.outcome === "failed" &&
              attempt.failureClass !== "capacity" &&
              attempt.error === res.error,
          );
        const failureRoute = {
          provider:
            failureAttempt?.provider ??
            route?.effectiveProvider ??
            providerName,
          model:
            failureAttempt?.model ??
            route?.effectiveModel ??
            spec.model?.name ??
            "unknown",
        };
        const previousRoute = state.permanentModelErrorRoute;
        const sameRoute =
          previousRoute?.provider === failureRoute.provider &&
          previousRoute?.model === failureRoute.model;
        state.consecutivePermanentModelErrors =
          (sameRoute ? (state.consecutivePermanentModelErrors ?? 0) : 0) + 1;
        state.permanentModelErrorRoute = failureRoute;
        if (
          state.consecutivePermanentModelErrors >=
          PERMANENT_MODEL_ERROR_THRESHOLD
        ) {
          const hold = {
            ...failureRoute,
            error: res.error.slice(0, 200),
          };
          saveState(stateFile, state);
          log(
            `provider hold: ${hold.provider}/${hold.model} — ${res.error.slice(0, 120)}`,
          );
          return {
            decision: "skip",
            skipReason: `provider hold: ${res.error}`,
            planned: exitPlanned,
            modelFailed: true,
            providerHold: hold,
            live,
            ...meter,
            decisionType: "model_error",
            writeAttempted: 0,
            writeAccepted: 0,
            ...observationReceipt,
          };
        }
      } else {
        // Availability failures have their own route-specific hold counter.
        // Charging them to the generic kill-switch as well disables BYO and
        // self-hosted agents that keep retrying outside the shared circuit.
        // Preserve prior transient/invalid-output failures until a valid
        // decision clears them; a provider hold is not evidence of recovery.
        state.consecutiveModelFailures += 1;
        state.consecutivePermanentModelErrors = 0;
        delete state.permanentModelErrorRoute;
      }
      saveState(stateFile, state);
      log(`model error: ${res.error}`);
      return {
        decision: "skip",
        skipReason: `model error: ${res.error}`,
        planned: exitPlanned,
        modelFailed: true,
        live,
        ...meter,
        decisionType: "model_error",
        writeAttempted: 0,
        writeAccepted: 0,
        ...observationReceipt,
      };
    }
    // A returned model response proves availability even if its decision JSON
    // is invalid. Output validation keeps its own failure counter below.
    state.consecutivePermanentModelErrors = 0;
    delete state.permanentModelErrorRoute;
    const parsed = parseDecision(res.text);
    if (capacitySpent) {
      // Persist only route provenance and a parsed action-presence bit in the
      // existing cycle log. Unknown adapters and malformed decisions must not
      // be miscounted as tool compliance; raw output stays unretained.
      const responseSource =
        res.responseSource === "tool_call" ||
        res.responseSource === "content_fallback" ||
        res.responseSource === "content"
          ? res.responseSource
          : "unknown";
      log(
        `capacity-response ${JSON.stringify({
          responseSource,
          withheldActionProposed: parsed.ok
            ? parsed.decision.actions.some(
                (action) => action.type === "futures_open",
              )
            : null,
        })}`,
      );
    }
    if (!parsed.ok) {
      state.consecutiveModelFailures += 1;
      saveState(stateFile, state);
      log(`model output invalid: ${parsed.error}`);
      return {
        decision: "skip",
        skipReason: `model output invalid: ${parsed.error}`,
        // Never persist raw model text (no-CoT privacy policy) — the parse error
        // in skipReason is the diagnostic; the malformed output is not stored.
        rawModelOutput: undefined,
        planned: exitPlanned,
        modelFailed: true,
        live,
        ...meter,
        decisionType: "model_error",
        writeAttempted: 0,
        writeAccepted: 0,
        ...observationReceipt,
      };
    }
    state.consecutiveModelFailures = 0;
    decision = parsed.decision;
    const callsLeft =
      policy.maxLlmCallsPerHour <= 0 ||
      (state.llmCallTimestamps ?? []).filter((t) => nowMs - t < 3_600_000)
        .length < policy.maxLlmCallsPerHour;
    if (
      overlooksAll(candidates, decision) &&
      callsLeft &&
      // Both questions have to fit the time one cycle is given.
      Date.now() - askedAt < SECOND_QUESTION_MS
    ) {
      const again = `${buildUserPrompt(
        { ...observation, ...entryView(spec, observation, candidates) },
        undefined,
        { ...userOptions, venues: withoutPm, lastRejections: undefined },
      )}\n\n${askAgain(candidates)}`;
      const againEst = Math.round((system.length + again.length) / 4);
      log(
        `the answer names none of the complete setups: asking once more (~${againEst} tok)`,
      );
      const second = await provider.decide({
        ...question,
        user: again,
        compactUser: undefined,
        timeoutMs: SECOND_QUESTION_MS,
      });
      const attempts = second.route?.attempts;
      const called = attempts
        ? attempts.some((attempt) => attempt.outcome !== "deferred")
        : second.ok || !second.deferred;
      const answer = second.ok ? parseDecision(second.text) : undefined;
      if (called) {
        noteLlmCall(state, gate.codes, nowMs);
        const by = second.route?.effectiveProvider ?? providerName;
        const spent = {
          promptTokens: second.usage?.promptTokens ?? againEst,
          completionTokens:
            second.usage?.completionTokens ??
            (second.ok ? Math.round(second.text.length / 4) : 0),
        };
        meter = {
          ...meter,
          tokensIn: meter.tokensIn + spent.promptTokens,
          tokensOut: meter.tokensOut + spent.completionTokens,
          estimatedCostUsd:
            meter.estimatedCostUsd +
            estimateCostUsd(by, spent.promptTokens, spent.completionTokens),
          ...(attempts
            ? { routeAttempts: [...(meter.routeAttempts ?? []), ...attempts] }
            : {}),
          ...(answer?.ok
            ? {
                effectiveProvider: by,
                effectiveModel:
                  second.route?.effectiveModel ?? spec.model?.name,
              }
            : {}),
          ...(second.usage
            ? { providerUsage: addUsage(meter.providerUsage, second.usage) }
            : {}),
        };
      }
      if (answer?.ok) decision = answer.decision;
      else
        log(
          `no usable second answer, the first one stands: ${second.ok ? answer?.error : second.error}`,
        );
    }
  }
  // Reasoning captured for the Arena terminal (keystone transparency): the
  // model's PARSED, sanitized short analysis + decision confidence. We do NOT
  // persist the full raw model text — a response can carry prose reasoning
  // around the JSON, and the privacy promise (frontend copy + CLAUDE.md
  // data-retention) is that raw model reasoning traces are NEVER stored, only
  // the sanitized rationale summary. Shared across the skip + act return paths.
  const rationale = decision.rationale;
  const confidence = decision.confidence;
  // undefined (not the raw text) → db.ts stores NULL for raw_model_output.
  const rawModelOutput = undefined;

  if (decision.decision === "skip" || decision.actions.length === 0) {
    if (
      !exitPlanned.length ||
      !exitPlanned.every((p) => p.executionPending === true)
    )
      state.consecutiveRejectCycles += 1;
    // Capture the abstention / forecast-only: the model evaluated a non-empty PM
    // universe and chose NOT to open, so the public evaluation must see it (else an
    // agent looks skilled by exposure choice alone). One post carries the whole
    // cohort via universeSize.
    const skipOpp = buildSkipOpportunity(
      decision,
      observation.pmMarkets,
      forecastEnabled,
    );
    if (skipOpp) await opportunities.post(skipOpp);
    // A valid new decision saw the feedback and did not repeat it.
    state.lastRejections = undefined;
    if (policy.oncePerCandle === true) noteCandleLooks(state, observation);
    saveState(stateFile, state);
    log(`model chose skip${decision.reason ? `: ${decision.reason}` : ""}`);
    return {
      decision: "skip",
      skipReason: decision.reason ?? "model chose skip",
      rationale,
      confidence,
      rawModelOutput,
      planned: exitPlanned,
      live,
      ...meter,
      decisionType: "skip",
      writeAttempted: decision.actions.length,
      writeAccepted: 0,
      ...(opportunities.posted ? { opportunity: opportunities.posted } : {}),
      ...(opportunities.report
        ? { opportunityReport: opportunities.report }
        : {}),
      ...observationReceipt,
    };
  }

  // VALIDATE (+ ACT when live). Quote evidence is fetched by the runner.
  const planned: PlannedAction[] = [];
  const protectionRefusals: PlannedAction[] = [];
  let riskIncreasesThisCycle = 0;
  let openCount = observation.openPositions.length;
  // RUNNING totals so multiple opens in one cycle accumulate correctly.
  const startBudget = capitalBudgetOf(observation);
  let openMarginMusd = startBudget.openMarginMusd;
  let cashAvailableMusd = observation.cashAvailableMusd;
  const capitalSizingEnabled = usesCapitalSizing(
    spec,
    providerName === "mechanical",
  );
  let committedCapitalMusd = startBudget.committedCapitalMusd;
  const capitalBudget = () => ({
    cashAvailableMusd: cashAvailableMusd ?? Number.NaN,
    committedCapitalMusd,
    openMarginMusd,
  });
  const realizedLossTodayMusd = Math.max(0, -state.realizedPnlTodayMusd);
  const targetedPositionIds: number[] = [];
  const targetedOrderIds: number[] = [];
  const pmEventsOpenedThisCycle: string[] = [];
  const pmCoinHorizonsOpenedThisCycle: PmCoinHorizon[] = [];
  let anyAccepted = false;
  let anyExecuted = false;
  let anyExecFailed = false;
  let anyPending = false;

  for (let action of decision.actions) {
    let capitalSizing: CapitalSizingAdjustment | undefined;
    // Resolve a short PM ref (pm1…pmN) to the canonical {source,slug,outcome} BEFORE
    // any quote/validation. Small models copy a 3-char ref reliably but mis-copy the
    // long outcomeExternalMarketId; an unknown/missing ref is rejected here with a
    // clear code instead of crashing the validator on an undefined id.
    if (action.type === "pm_open") {
      const resolved = resolvePmRef(action, observation.pmMarkets);
      if (!resolved.ok) {
        planned.push({
          action,
          accepted: false,
          code: resolved.code,
          reason: resolved.reason,
        });
        log(`reject pm_open: ${resolved.code} (${resolved.reason})`);
        continue;
      }
      action = resolved.action;
      // Anti-churn for PM (the analog of the futures duplicate_intent guard):
      // block re-betting a market+outcome we ALREADY hold an open position on.
      // Without this a model re-bets the same mispriced market every cycle (one
      // agent opened 25 identical bets) — pure churn. The model SEES its holdings
      // in observation.pmPositions; this enforces it. Bet a DIFFERENT market instead.
      const pm = resolved.action; // narrowed to pm_open (canonical triple filled)
      const heldPm = observation.pmPositions.find(
        (p) =>
          (p.source ?? "").toLowerCase() === (pm.source ?? "").toLowerCase() &&
          (p.slug ?? "").toLowerCase() === (pm.slug ?? "").toLowerCase() &&
          p.outcomeExternalMarketId === pm.outcomeExternalMarketId,
      );
      if (heldPm) {
        planned.push({
          action,
          accepted: false,
          code: "duplicate_intent",
          reason: `already hold a PM bet on ${pm.slug} / ${pm.outcomeExternalMarketId} — do not re-bet the same market+outcome (churn); pick a different market or skip`,
        });
        log(`reject pm_open: duplicate_intent (hold PM ${pm.slug})`);
        continue;
      }
      // Market-aware forecast submission (HOUSE_AGENT_FORECAST_ENABLED, default ON).
      // Attach the model's OWN probability the backed side wins — clamped to [1,99],
      // OMITTED when absent/unparseable (a bad forecast never blocks the trade), and
      // NEVER defaulted to the market price. Flag OFF strips any forecast so the open
      // request is byte-identical to pre-forecast behavior.
      if (forecastEnabled) {
        const fc = sanitizeForecastProbability(pm.forecastProbability);
        if (fc != null) {
          const mkt = observation.pmMarkets.find(
            (m) =>
              (m.source ?? "").toLowerCase() ===
                (pm.source ?? "").toLowerCase() &&
              (m.slug ?? "").toLowerCase() === (pm.slug ?? "").toLowerCase() &&
              m.outcomeExternalMarketId === pm.outcomeExternalMarketId,
          );
          const marketPct =
            typeof mkt?.probability === "number" &&
            Number.isFinite(mkt.probability)
              ? Math.round(mkt.probability * 100)
              : undefined;
          // Anti-echo: an exact match on the market's integer probability is
          // LOGGED here so echo rates stay observable, and the value is never
          // silently mutated. The open itself no longer proceeds on it: an
          // echo is a zero-edge trade by the model's own numbers, so the
          // forecast-edge gate in decisionValidator rejects it downstream
          // (forecast_no_positive_edge). NOTE: the
          // market-implied BENCHMARK agent (provider "mechanical", model.name
          // "market-implied") echoes the market probability BY DESIGN — it IS the
          // baseline definition — so a 100% echo rate there is expected, not a
          // defect. Its agentModel/description say BENCHMARK so this log line is
          // never mistaken for a mispriced skill agent.
          if (marketPct != null && Math.round(fc) === marketPct) {
            log(
              `pm_open forecast ${fc} == market prob ${marketPct}% (echo) — zero claimed edge`,
            );
          }
          action = { ...pm, forecastProbability: fc };
        } else {
          action = { ...pm, forecastProbability: undefined };
        }
      } else if (pm.forecastProbability != null) {
        // Flag off but the model still emitted a forecast — strip it so the request
        // carries NO forecastProbability field (byte-identical to pre-forecast).
        action = { ...pm, forecastProbability: undefined };
      }
    }
    // A stop closer than the agent's smallest distance moves out to it, with the
    // target and the size, instead of costing the trade.
    let stopRepair: StopRepair | undefined;
    if (action.type === "futures_open") {
      const coin = baseSymbol(action.symbol);
      const moved = moveStopOut(
        action,
        spec.risk,
        observation.watch.find((w) => baseSymbol(w.symbol) === coin),
      );
      if (moved) {
        action = moved.action;
        stopRepair = moved.repair;
        log(
          `moved ${coin} stop ${stopRepair.requestedStopLossPrice} -> ${stopRepair.appliedStopLossPrice} (${stopRepair.minDistance})`,
        );
      }
    }
    if (capitalSizingEnabled) {
      const sized = prepareCapitalAction(
        action,
        spec,
        observation,
        capitalBudget(),
      );
      capitalSizing = sized.adjustment;
      if (sized.rejection) {
        planned.push({
          action,
          accepted: false,
          code: "capital_sizing_unavailable",
          reason: sized.rejection,
          capitalSizing,
          ...(stopRepair ? { stopRepair } : {}),
        });
        log(`reject ${action.type}: capital sizing (${sized.rejection})`);
        continue;
      }
      action = sized.action;
      if (capitalSizing?.sizedAmountMusd !== undefined)
        log(
          `paper capital ${capitalSizing.version}: ${capitalSizing.proposedAmountMusd} -> ${capitalSizing.sizedAmountMusd}mUSD (${capitalSizing.basis})`,
        );
    }
    // Anti-churn critic: block re-opening a futures position we ALREADY hold unless
    // it's a confirmed WINNER with room (a legit scale-in). Stops the re-open-a-
    // loser / re-open-into-the-cap churn deterministically — before we even spend a
    // quote — with a clear "duplicate_intent" instead of a cryptic cap reject. The
    // runner caps remain the backstop; this is the cleaner, earlier stop.
    if (action.type === "futures_open") {
      // Bind the narrowed action to a const: `action` is a reassignable loop var
      // (pm-resolve + the take-profit repair below both write to it), and a later
      // reassignment would otherwise widen it back to the union inside this
      // closure's control-flow analysis.
      const fo = action;
      const ab = baseSymbol(fo.symbol);
      const held = observation.openPositions.find(
        (p) =>
          p.venue === "futures" &&
          p.side === fo.side &&
          baseSymbol(p.symbol) === ab,
      );
      if (held) {
        const winning = (held.unrealizedPnlMusd ?? 0) > 0;
        const hasRoom =
          openCount < spec.risk.maxConcurrentPositions &&
          openMarginMusd + fo.marginMusd <= spec.limits.maxOpenMarginMusd;
        if (!(winning && hasRoom)) {
          planned.push({
            action,
            accepted: false,
            code: "duplicate_intent",
            ...(capitalSizing ? { capitalSizing } : {}),
            ...(stopRepair ? { stopRepair } : {}),
            reason: `already hold ${fo.symbol} ${fo.side}${winning ? " (no margin room to add)" : " — manage it, do not average down or re-open"}`,
          });
          log(
            `reject ${action.type}: duplicate_intent (hold ${fo.symbol} ${fo.side})`,
          );
          continue;
        }
      }
    }
    // Supported-reference preflight (backend-v2 #106, J-74): skip a NEW futures
    // open on a coin the observation EXPLICITLY reports has no supported (or only
    // a stale) perpetual reference, before spending a quote the server gate would
    // refuse. Unknown eligibility, adds/management on a held coin, spot and PM
    // pass; the server gate stays authoritative at quote/open time.
    const preflight = futuresEntryPreflight(action, observation);
    if (preflight) {
      planned.push({
        action,
        accepted: false,
        code: preflight.code,
        ...(capitalSizing ? { capitalSizing } : {}),
        ...(stopRepair ? { stopRepair } : {}),
        reason: preflight.reason,
      });
      log(`reject ${action.type}: ${preflight.code}`);
      continue;
    }
    const quote = await fetchQuote(client, action, observation, baseTrace, {
      pmMinEntryProbabilityPct: spec.risk.pmMinEntryProbabilityPct,
    });
    // Early PM skip: the quote's openBlocked preview tells us a pm/open right now
    // would be rejected 422 by the open-time quality gate (distinct from the
    // eligible/blockReasons SHAPE gate the validator checks). Bail here with a clear
    // reason instead of burning the open attempt on a guaranteed 422.
    if (action.type === "pm_open" && quote?.openBlocked === true) {
      const reasons = Array.isArray(quote.openBlockReasons)
        ? (quote.openBlockReasons as unknown[]).map(String)
        : [];
      planned.push({
        action,
        accepted: false,
        code: "pm_open_blocked",
        ...(capitalSizing ? { capitalSizing } : {}),
        ...(stopRepair ? { stopRepair } : {}),
        reason: `open-time quality gate would reject this (422): ${JSON.stringify(reasons)}`,
        quote,
      });
      log(
        `skip pm_open early: openBlocked (${reasons.join(",") || "quality gate"})`,
      );
      continue;
    }
    // Auto-clamp a missing/wrong-side futures take-profit to a valid R:R target
    // off the stop, so the open isn't silently rejected server-side (the runner
    // owns trigger orientation; weak models routinely mis-sign it). Under a
    // capital policy a correct-side TP inside the R:R floor is widened to it.
    let takeProfitRepair: TakeProfitRepair | undefined;
    {
      const fixed = repairFuturesTakeProfit(
        action,
        quote,
        capitalSizingEnabled ? spec.capitalSizing?.minRewardRisk : undefined,
        spec.risk.targetR,
      );
      if (fixed.outOfReach) {
        planned.push({
          action,
          accepted: false,
          code: "reward_risk_out_of_reach",
          reason: `the stop is so far away that ${spec.risk.targetR} times its distance would end below zero`,
          quote,
          ...(capitalSizing ? { capitalSizing } : {}),
          ...(stopRepair ? { stopRepair } : {}),
        });
        log(`reject ${action.type}: reward_risk_out_of_reach`);
        continue;
      }
      if (fixed.repaired) {
        // Diagnostics keep the model's own request next to the applied target.
        const requested = (action as { takeProfitPrice?: number })
          .takeProfitPrice;
        action = fixed.action;
        takeProfitRepair = {
          requestedTakeProfitPrice:
            typeof requested === "number" && Number.isFinite(requested)
              ? requested
              : null,
          appliedTakeProfitPrice: (action as { takeProfitPrice: number })
            .takeProfitPrice,
          reason: fixed.reason ?? "missing",
        };
        log(
          `repaired ${action.type} take-profit ${requested ?? "missing"} -> ${(action as { takeProfitPrice?: number }).takeProfitPrice} (${fixed.reason === "own_multiple" ? `${spec.risk.targetR} x the distance to the stop` : "R:R off stop; model TP was missing, wrong-side or inside the reward:risk floor"})`,
        );
      }
    }
    const ctx: DecisionContext = {
      spec,
      // Benchmarks submit a known forecast on purpose (see DecisionContext).
      mechanical: providerName === "mechanical",
      // Inherit the decision-level confidence so the per-action abstention gate
      // doesn't reject a model that reports conviction on the decision (the
      // output contract) rather than on each action.
      decisionConfidence: decision.confidence,
      observation,
      quote,
      riskIncreasesThisCycle,
      riskIncreasesToday: state.riskIncreasesToday,
      openCount,
      cashAvailableMusd,
      openMarginMusd,
      realizedLossTodayMusd,
      targetedPositionIds,
      targetedOrderIds,
      pmEventsOpenedThisCycle,
      pmCoinHorizonsOpenedThisCycle,
      nowMs: Date.now(),
    };
    const v = validateAction(action, ctx);
    if (!v.valid) {
      planned.push({
        action,
        accepted: false,
        code: v.code,
        reason: v.reason,
        quote,
        ...(capitalSizing ? { capitalSizing } : {}),
        ...(stopRepair ? { stopRepair } : {}),
        ...(takeProfitRepair ? { takeProfitRepair } : {}),
      });
      log(`reject ${action.type}: ${v.code} (${v.reason})`);
      continue;
    }
    const capitalRejection = capitalSizingEnabled
      ? validateCapitalAction(action, spec, observation, capitalBudget(), quote)
      : undefined;
    if (capitalRejection) {
      planned.push({
        action,
        accepted: false,
        code: capitalRejection,
        reason: "paper capital policy rejected quoted economics",
        quote,
        capitalSizing,
        ...(stopRepair ? { stopRepair } : {}),
        ...(takeProfitRepair ? { takeProfitRepair } : {}),
      });
      log(`reject ${action.type}: ${capitalRejection}`);
      continue;
    }
    anyAccepted = true;
    if (action.type === "futures_close" || action.type === "futures_set_sltp") {
      targetedPositionIds.push(action.positionId);
    }
    if (action.type === "spot_cancel") {
      targetedOrderIds.push(action.orderId);
    }
    if (action.type === "pm_open") {
      pmEventsOpenedThisCycle.push(pmEventKey(action.source, action.slug));
      const opened = observation.pmMarkets.find(
        (m) =>
          m.source === action.source.toLowerCase() &&
          m.slug === action.slug.toLowerCase() &&
          m.outcomeExternalMarketId === action.outcomeExternalMarketId,
      );
      const horizon = opened
        ? pmCoinHorizonOf(opened, pmReferenceMs(observation.asOf, ctx.nowMs))
        : null;
      if (horizon) pmCoinHorizonsOpenedThisCycle.push(horizon);
    }
    if (!live) {
      planned.push({
        action,
        accepted: true,
        quote,
        executed: false,
        ...(capitalSizing ? { capitalSizing } : {}),
        ...(stopRepair ? { stopRepair } : {}),
        ...(takeProfitRepair ? { takeProfitRepair } : {}),
      });
      // Opt-in simulations reserve the same accepted capital as paper-live.
      // No close/sell proceeds are credited until a future observed wallet read.
      if (capitalSizingEnabled && isRiskIncreasingAction(action)) {
        riskIncreasesThisCycle += 1;
        const spent = capitalCashCost(action, quote);
        cashAvailableMusd = (cashAvailableMusd ?? 0) - spent;
        committedCapitalMusd += spent;
        if (action.type === "futures_open") {
          openCount += 1;
          openMarginMusd += action.marginMusd;
        }
      }
      log(`DRY-RUN: would ${action.type}`);
      continue;
    }
    // Deterministic idempotency key: stable per intent, advanced only on
    // confirmed success — a lost response replays, a new intent gets a new key.
    const intentKey = intentKeyOf(action);
    const seq = state.intentSeq[intentKey] ?? 0;
    const idem = `${runId}:${intentKey}:${seq}`;
    const meta = action as { confidence?: number; rationaleSummary?: string };
    const trace = {
      ...makeTrace(
        runId,
        decisionId,
        spec,
        meta.confidence ?? decision.confidence,
        // The trade's "why" on the Arena live floor. For house agents on the
        // new prompt prefer the call of an open, then the
        // model's per-action summary; else the decision rationale, but kept HONEST about this action's
        // market (a multi-action decision's rationale can be about a DIFFERENT market
        // than a secondary trade — see rationaleForAction). Sanitized short reasoning
        // only — never raw chain-of-thought.
        rationaleForAction(
          action,
          decision.rationale,
          (deps.publishHouseCall === true && !promptV1
            ? statedCall(action)
            : undefined) ?? meta.rationaleSummary,
          decision.actions.length,
        ),
      ),
      ...observationReceipt,
    };
    const r = await executeAction(
      client,
      action,
      observation,
      trace,
      idem,
      provenance,
      { pmMinEntryProbabilityPct: spec.risk.pmMinEntryProbabilityPct },
    );
    const outcome = executionOutcome(action, r);
    planned.push({
      action,
      accepted: true,
      quote,
      executed: outcome.executed,
      ...exitOutcomeMetadata(outcome),
      result: r.data,
      ...(capitalSizing ? { capitalSizing } : {}),
      ...(stopRepair ? { stopRepair } : {}),
      ...(takeProfitRepair ? { takeProfitRepair } : {}),
    });
    if (outcome.newWrite) {
      state.intentSeq[intentKey] = seq + 1;
      state.writesToday += 1;
    }
    if (outcome.pending) anyPending = true;
    if (outcome.executed) {
      anyExecuted = true;
      if (outcome.v2 && action.type === "futures_close")
        forgetThesis(state, thesisKey("futures", action.positionId));
      if (isRiskIncreasingAction(action)) {
        riskIncreasesThisCycle += 1;
        state.riskIncreasesToday += 1;
      }
      if (action.type === "futures_open") {
        openCount += 1;
        openMarginMusd += action.marginMusd;
      }
      // Slice 2: persist the thesis this open was made on, keyed to the position
      // the server returned and sanitized side-aware (a wrong-side level would
      // fire on the next tick). An add to a held position keeps the ORIGINAL
      // thesis: restating a looser one on a loser is the churn this ends.
      if (action.type === "futures_open" || action.type === "pm_open") {
        const { key, bound } = bindOpenedThesis(
          action,
          r.data,
          observation.asOf,
          quote,
          (entryPrice) => {
            if (action.type !== "futures_open") return undefined;
            const coin = baseSymbol(action.symbol);
            const floor = stopFloorOf(
              spec.risk,
              observation.watch.find((w) => baseSymbol(w.symbol) === coin),
              entryPrice,
            );
            return floor && "pct" in floor ? floor.pct : undefined;
          },
          spec.risk,
        );
        if (key && state.theses?.[key]) {
          log(`thesis: ${key} keeps its original thesis (add)`);
        } else if (key && bound) {
          rememberThesis(state, bound.thesis);
          log(
            `thesis bound to ${key}: "${bound.thesis.summary}"` +
              (bound.notes.length > 0 ? ` (${bound.notes.join("; ")})` : ""),
          );
        } else if (key) {
          log(
            `thesis: none stated for ${key}; only its stop/target will exit it`,
          );
        }
      }
      // Decrement running cash by what this action consumed (futures margin /
      // spot buy notional / PM stake) so a later action this cycle sees it spent.
      if (cashAvailableMusd != null)
        cashAvailableMusd -= capitalSizingEnabled
          ? capitalCashCost(action, quote)
          : cashConsumed(action, quote);
      if (capitalSizingEnabled)
        committedCapitalMusd += capitalCashCost(action, quote);
    } else if (!outcome.pending) {
      anyExecFailed = true;
      // The mark can move after local validation. This explicit API rejection
      // confirms that the protection update was refused. A timeout/5xx cannot
      // establish that nothing happened and must never enter this feedback.
      const response = asObj(r.data);
      if (
        action.type === "futures_set_sltp" &&
        r.status === 422 &&
        response.error === "sl_tp_invalid"
      ) {
        const codes = Array.isArray(response.blockReasons)
          ? response.blockReasons.filter(
              (code): code is string =>
                typeof code === "string" && /^[a-z][a-z0-9_]{0,79}$/.test(code),
            )
          : [];
        protectionRefusals.push({
          action,
          accepted: false,
          code: "sl_tp_invalid",
          reason: codes.slice(0, 5).join(", ") || "Recheck the current mark.",
        });
      }
      // A transport/server failure does not prove an entry stayed unfilled.
      // Reserve its possible spend for subsequent actions this cycle, without
      // recording a confirmed trade or advancing its idempotency sequence.
      if (
        capitalSizingEnabled &&
        isRiskIncreasingAction(action) &&
        (r.status <= 0 || r.status >= 500)
      ) {
        riskIncreasesThisCycle += 1;
        const spent = capitalCashCost(action, quote);
        cashAvailableMusd = (cashAvailableMusd ?? 0) - spent;
        committedCapitalMusd += spent;
        if (action.type === "futures_open") {
          openCount += 1;
          openMarginMusd += action.marginMusd;
        }
        log(`paper capital reserved after ambiguous ${action.type} response`);
      }
      // Quote-expiry capture: a validated pm_open the SERVER rejected at act time
      // with a 422 mock_entry_blocked — the eligibility/quality/pricing state moved
      // between the quote we validated and the act, so the quote expired. Report it
      // (once-per-cycle; carries the universe breadth in the cohort field).
      if (action.type === "pm_open" && isQuoteExpiredResult(r.status, r.data)) {
        const pm = action;
        await opportunities.post({
          kind: "quote_expired",
          source: pm.source,
          slug: pm.slug,
          outcomeExternalMarketId: pm.outcomeExternalMarketId,
          universeSize: observation.pmMarkets.length,
          forecastProbability: forecastEnabled
            ? sanitizeForecastProbability(pm.forecastProbability)
            : undefined,
          marketProbability: marketPct(
            findPmMarket(observation.pmMarkets, pm)?.probability,
          ),
          reasonCode: blockReasonsOf(r.data),
        });
      }
    }
    log(
      `${outcome.executed ? "executed" : outcome.pending ? "pending" : "FAILED"} ${action.type} (HTTP ${r.status})`,
    );
  }

  // Reset the reject kill-switch only on real PROGRESS: an accepted-but-FAILED
  // live write is not progress, or a persistently failing live agent would
  // never trip the kill-switch.
  const progressed = live ? anyExecuted : anyAccepted;
  state.lastRejections = lastRejectionsOf(
    [...planned, ...protectionRefusals],
    observation.asOf,
  );
  if (policy.oncePerCandle === true)
    noteCandleLooks(state, observation, [...planned, ...protectionRefusals]);
  state.consecutiveRejectCycles = progressed
    ? 0
    : (planned.length > 0 &&
          planned.every((p) => p.code === "risk_read_incomplete")) ||
        (live &&
          anyPending &&
          planned.every((p) => p.executionPending === true))
      ? state.consecutiveRejectCycles
      : state.consecutiveRejectCycles + 1;
  state.consecutiveExecFailures =
    anyExecFailed && !anyExecuted
      ? state.consecutiveExecFailures + 1
      : !anyExecuted && anyPending
        ? state.consecutiveExecFailures
        : 0;
  state.rateLimitHits = client.rateLimitHits ?? state.rateLimitHits;
  // Memory describes completed moves, not policy acceptance. A backend rejection,
  // lost response, or dry-run plan must not become "opened" / "trailed stop" in
  // the next model prompt. Attempts remain in planned[] and the audit ledger.
  const moves = planned
    .filter(
      (p) => p.accepted && p.executed === true && p.executionReplayed !== true,
    )
    .map((p) => summarizeAction(p.action));
  if (moves.length > 0) {
    // A cycle-wide rationale may describe a failed/rejected sibling action.
    // Keep it only when every proposed action executed; per-action theses are
    // already included by summarizeAction for confirmed opens.
    const confirmedRationale =
      moves.length === planned.length ? rationale : undefined;
    const did = `${moves.join("; ")}${confirmedRationale ? ` — ${confirmedRationale.slice(0, 90)}` : ""}`;
    state.journal = [
      ...(state.journal ?? []),
      { at: observation.asOf, did },
    ].slice(-10);
  }
  saveState(stateFile, state);
  if (live && anyExecuted) await exportRunEvidence(client, runId);
  return {
    decision: "act",
    rationale,
    confidence,
    rawModelOutput,
    planned: [...exitPlanned, ...planned],
    live,
    ...meter,
    decisionType: "act",
    writeAttempted: decision.actions.length,
    writeAccepted: planned.filter((p) => p.accepted).length,
    ...(opportunities.posted ? { opportunity: opportunities.posted } : {}),
    ...(opportunities.report
      ? { opportunityReport: opportunities.report }
      : {}),
    ...observationReceipt,
  };
}

export interface LoopOptions {
  once?: boolean;
  maxCycles?: number;
}

export async function runLoop(
  deps: RunnerDeps,
  opts: LoopOptions = {},
): Promise<CycleResult[]> {
  const results: CycleResult[] = [];
  const cadenceMs = parseCadenceMs(deps.spec.trigger.cadence) ?? 3_600_000;
  const log = deps.log ?? (() => {});
  let cycles = 0;
  for (;;) {
    const r = await runCycle(deps);
    results.push(r);
    cycles += 1;
    if (r.disabled) break;
    if (opts.once) break;
    if (opts.maxCycles && cycles >= opts.maxCycles) break;
    log(`sleeping ${Math.round(cadenceMs / 1000)}s until next cycle`);
    await sleep(cadenceMs);
  }
  return results;
}
