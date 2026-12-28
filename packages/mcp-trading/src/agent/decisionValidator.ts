// The decision gate: re-check EVERY proposed action against the spec's hard caps
// BEFORE any write. The model only proposes; this disposes. Because the caps
// come from the spec (not the observation or the model), a prompt-injection in
// market text cannot widen a limit or force a trade. Covers futures + spot + PM.

import {
  AgentSpec,
  Observation,
  OpenPosition,
  ProposedAction,
  QuoteEvidence,
  ValidationResult,
  WatchEntry,
  ok,
  fail,
  actionVenue,
  spotBuyCost,
} from "./types.js";
import { checkEntryPredicates } from "./entryPredicates.js";
import { runsAlone } from "./openTradeRule.js";
import { baseSymbol } from "./setups.js";
import { hasStopFloor, STOP_FLOOR_SLACK, stopFloorOf } from "./stopFloor.js";
import { universeEntryBlock } from "./universe.js";

export interface DecisionContext {
  /**
   * True for the mechanical BENCHMARK agents (provider "mechanical"), whose
   * forecast is a deliberate calibration baseline rather than an edge claim:
   * market-implied submits exactly the market probability and base-rate
   * submits a flat 50. Their whole purpose is to bet the same markets at a
   * known forecast, so the forecast-edge gate below does not apply to them.
   */
  mechanical?: boolean;
  spec: AgentSpec;
  // The model reports `confidence` at the DECISION level (per the output
  // contract); the per-action abstention gate inherits it when an action omits
  // its own, so a contract-following model isn't auto-rejected at confidence 0.
  decisionConfidence?: number;
  observation: Observation;
  quote?: QuoteEvidence; // for futures_open — fetched by the runner, not the model
  riskIncreasesThisCycle: number;
  riskIncreasesToday: number;
  openCount: number;
  cashAvailableMusd: number | null; // RUNNING: decremented after each open this cycle
  openMarginMusd: number; // RUNNING: total open margin (existing + this cycle)
  realizedLossTodayMusd: number; // today's realized LOSS as a positive number
  targetedPositionIds: number[]; // futures positions already acted on this cycle
  targetedOrderIds: number[]; // spot orders already cancelled this cycle
  // PM events ("source/slug") of pm_opens ACCEPTED earlier this cycle, one
  // entry per accepted open, for risk.pmMaxOpenPerEvent. Optional so callers
  // without the per-event policy need not track it.
  pmEventsOpenedThisCycle?: string[];
  // Coin horizons of pm_opens ACCEPTED earlier this cycle, one entry per
  // accepted open with a known coin and plausible end, for
  // risk.pmMaxOpenPerCoinHorizon. Optional like pmEventsOpenedThisCycle.
  pmCoinHorizonsOpenedThisCycle?: PmCoinHorizon[];
  // Validation clock (epoch ms), injected by the runner at validation time,
  // AFTER the model call. Time-based rules use the later of this and
  // observation.asOf, so a slow model call cannot open inside a cutoff the
  // observation was still outside of. Absent = observation.asOf only.
  nowMs?: number;
}

/**
 * Edge (points) risk.pmMinEdgeGapPct requires at a fee-inclusive entry cost:
 * pct% of the room left to 100. Cost at or above 100 leaves no room, so any
 * positive gap rule makes the requirement unreachable rather than zero.
 */
export function requiredGapEdgePoints(
  entryPct: number,
  gapPct: number,
): number {
  const room = 100 - entryPct;
  if (room <= 0) return gapPct > 0 ? Number.POSITIVE_INFINITY : 0;
  return (gapPct / 100) * room;
}

/** Ends within this of each other share a coin horizon (venue date splits). */
export const PM_COIN_HORIZON_WINDOW_MS = 24 * 60 * 60 * 1000;
/** An end beyond this is a venue sentinel, never a real horizon. */
export const PM_PLAUSIBLE_END_MAX_MS = 5 * 365 * 24 * 60 * 60 * 1000;

export interface PmCoinHorizon {
  coins: string[];
  endMs: number;
}

/** The later of observation.asOf and the validation clock, when known. */
export function pmReferenceMs(asOf: string, nowMs?: number): number {
  return Math.max(
    ...[Date.parse(asOf), nowMs ?? NaN].filter((t) => Number.isFinite(t)),
  );
}

/**
 * The coin horizon of a market or held position, or null when it cannot be
 * grouped: no linked coin, or an end that is missing, unparseable, not after
 * the reference time, or more than 5 years after it (venue sentinels).
 */
export function pmCoinHorizonOf(
  item: { coins?: string[]; endDate?: string },
  refMs: number,
): PmCoinHorizon | null {
  const coins = item.coins ?? [];
  if (coins.length === 0 || !item.endDate || !Number.isFinite(refMs))
    return null;
  const endMs = Date.parse(item.endDate);
  if (
    !Number.isFinite(endMs) ||
    endMs <= refMs ||
    endMs - refMs > PM_PLAUSIBLE_END_MAX_MS
  )
    return null;
  return { coins, endMs };
}

/** Event key shared by pm_open actions, held positions and markets. */
export function pmEventKey(source: string, slug: string): string {
  return `${source.toLowerCase()}/${slug.toLowerCase()}`;
}

const SERVER_MAX_LEVERAGE = 20;
// Minimum edge, in probability POINTS, between the model's own forecast for
// the outcome it is backing and what that outcome currently costs. Live
// 2026-09-02: of 7 executed pm_opens in the first release window, 3 backed an
// outcome their own forecast priced at or BELOW the market (worst -53 points,
// mean -0.7), i.e. an agent paid 65 for something it thought was worth 45. A
// few points of cushion also covers spread and fees rather than trading a
// rounding difference. Env-tunable for a fleet retune without a redeploy.
const PM_MIN_FORECAST_EDGE_POINTS = (() => {
  const raw = Number(process.env.AGENT_PM_MIN_FORECAST_EDGE_POINTS);
  return Number.isFinite(raw) && raw >= 0 ? raw : 2;
})();

const PM_MIN_STAKE_MUSD = 10; // server minimum prediction-market stake

// Match backend-v2 validateSlTpPrices, including its boundary tolerance. This
// preflight uses observed evidence only; the API still checks a fresh mark and
// locked position at execution. Older observations can omit these prices.
export const TRIGGER_PRICE_EPS = 1e-8;
function validateTriggerUpdate(
  action: Extract<ProposedAction, { type: "futures_set_sltp" }>,
  pos: OpenPosition,
): ValidationResult {
  // executeAction omits null as well as undefined; neither clears a trigger in
  // this runner. Check the resulting state, including retained protection.
  const sl = action.stopLossPrice ?? pos.stopLossPrice;
  const tp = action.takeProfitPrice ?? pos.takeProfitPrice;
  const positive = (value: number | undefined): value is number =>
    typeof value === "number" && Number.isFinite(value) && value > 0;
  if (sl != null && !positive(sl))
    return fail(
      "invalid_stop_loss_price",
      `position ${pos.id}: stop loss must be finite and positive`,
    );
  if (tp != null && !positive(tp))
    return fail(
      "invalid_take_profit_price",
      `position ${pos.id}: take profit must be finite and positive`,
    );
  if (pos.side !== "long" && pos.side !== "short") return ok();
  const long = pos.side === "long";
  const mark = pos.markPrice;
  const liq = pos.liquidationPrice;
  if (sl != null) {
    if (
      positive(mark) &&
      (long ? sl >= mark - TRIGGER_PRICE_EPS : sl <= mark + TRIGGER_PRICE_EPS)
    ) {
      return fail(
        long ? "stop_loss_not_below_mark" : "stop_loss_not_above_mark",
        `position ${pos.id}: ${pos.side} effective stop ${sl} must be ${long ? "below" : "above"} observed mark ${mark}; omitted triggers keep their existing values`,
      );
    }
    if (
      positive(liq) &&
      (long ? sl <= liq + TRIGGER_PRICE_EPS : sl >= liq - TRIGGER_PRICE_EPS)
    ) {
      return fail(
        long
          ? "stop_loss_not_above_liquidation"
          : "stop_loss_not_below_liquidation",
        `position ${pos.id}: ${pos.side} effective stop ${sl} must be ${long ? "above" : "below"} observed liquidation ${liq}; omitted triggers keep their existing values`,
      );
    }
  }
  if (
    tp != null &&
    positive(mark) &&
    (long ? tp <= mark + TRIGGER_PRICE_EPS : tp >= mark - TRIGGER_PRICE_EPS)
  ) {
    return fail(
      long ? "take_profit_not_above_mark" : "take_profit_not_below_mark",
      `position ${pos.id}: ${pos.side} effective take profit ${tp} must be ${long ? "above" : "below"} observed mark ${mark}; omitted triggers keep their existing values`,
    );
  }
  return ok();
}

// Entry budgets are exposure budgets, not emergency-action budgets. Closing a
// futures position, updating its protection, cancelling an order, or selling
// spot reduces/contains risk and must remain available after an entry cap.
/**
 * True when a thesis says, in so many words, that it is betting AGAINST the
 * outcome the action is buying. Deliberately narrow: it fires only when the
 * negation names the backed outcome directly ("betting against the Up
 * outcome" while buying Up), because a false positive here silences a
 * legitimate trade. Live shape 2026-09-02, cycle 863728.
 */
export function thesisContradictsOutcome(
  summary: string | undefined,
  outcomeName: string | undefined,
): boolean {
  if (!summary || !outcomeName) return false;
  const outcome = outcomeName.trim().toLowerCase();
  if (!outcome) return false;
  const escaped = outcome.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const negation = new RegExp(
    "\\b(?:against|fade|fading)\\s+(?:the\\s+)?[\"']?" + escaped + "\\b",
    "i",
  );
  return negation.test(summary);
}

export function isRiskIncreasingAction(action: ProposedAction): boolean {
  return (
    action.type === "futures_open" ||
    action.type === "pm_open" ||
    (action.type === "spot_order" && action.side === "buy")
  );
}

/** The agent's minimum stop distance: why this stop is too close, or undefined. */
function stopTooClose(
  action: Extract<ProposedAction, { type: "futures_open" }>,
  spec: AgentSpec,
  quoted: number | undefined,
  entry: WatchEntry,
): string | undefined {
  const stop = action.stopLossPrice;
  const price = quoted ?? entry.priceUsd;
  if (stop == null) return undefined;
  const floor = stopFloorOf(spec.risk, entry, price);
  if (floor === undefined || price === undefined) return undefined;
  if ("problem" in floor) return floor.problem;
  const distance = (Math.abs(price - stop) / price) * 100;
  if (distance >= floor.pct * STOP_FLOOR_SLACK) return undefined;
  return `stop ${stop} is only ${distance.toFixed(2)}% from the price ${price}; at least ${floor.pct.toFixed(2)}% is needed (${floor.by}). Costs would take too much of what the trade risks: use a level further away with a smaller position, or skip`;
}

/**
 * The same floor for the stop of an open trade. A tighter stop undoes the
 * distance the trade was opened with; setting one where none was, keeping it or
 * moving it away is never refused here.
 */
function stopMovedTooClose(
  action: Extract<ProposedAction, { type: "futures_set_sltp" }>,
  pos: OpenPosition,
  spec: AgentSpec,
  watch: readonly WatchEntry[],
): string | undefined {
  const stop = action.stopLossPrice;
  const current = pos.stopLossPrice;
  if (!hasStopFloor(spec.risk) || stop == null || current == null)
    return undefined;
  if (pos.side !== "long" && pos.side !== "short") return undefined;
  const entry = watch.find(
    (w) => baseSymbol(w.symbol) === baseSymbol(pos.symbol),
  );
  const price = pos.markPrice ?? entry?.priceUsd;
  const closer = pos.side === "long" ? stop - current : current - stop;
  if (closer <= 0) return undefined;
  const floor = stopFloorOf(spec.risk, entry, price);
  if (floor === undefined || price === undefined)
    return `no current price for ${pos.symbol}, so the minimum stop distance cannot be checked; stop ${current} stays`;
  if ("problem" in floor) return `${floor.problem}; stop ${current} stays`;
  const distance = (Math.abs(price - stop) / price) * 100;
  if (distance >= floor.pct * STOP_FLOOR_SLACK) return undefined;
  return `stop ${stop} would be only ${distance.toFixed(2)}% from the price ${price}; a stop can move closer only down to ${floor.pct.toFixed(2)}% (${floor.by}). Stop ${current} stays`;
}

export function validateAction(
  action: ProposedAction,
  ctx: DecisionContext,
): ValidationResult {
  const { spec, observation } = ctx;

  const venue = actionVenue(action);
  if (!spec.venues.includes(venue)) {
    return fail(
      "venue_not_allowed",
      `venue ${venue} not in [${spec.venues.join(", ")}]`,
    );
  }

  if (spec.sync.requirePollBeforeWrite && !observation.polledBeforeWrite) {
    return fail(
      "no_poll_before_write",
      "must successfully poll /trades before writing",
    );
  }
  const increasesRisk = isRiskIncreasingAction(action);
  if (increasesRisk && observation.riskReadIssue) {
    return fail("risk_read_incomplete", observation.riskReadIssue);
  }
  const entryCondition = checkEntryPredicates(action, spec, observation);
  if (!entryCondition.valid) return entryCondition;
  if (
    increasesRisk &&
    ctx.riskIncreasesThisCycle >= spec.limits.maxWritesPerCycle
  ) {
    return fail(
      "write_budget_exceeded",
      `maxWritesPerCycle ${spec.limits.maxWritesPerCycle} reached`,
    );
  }
  // maxTradesPerDay <= 0 means UNLIMITED daily trade count — house agents are never
  // throttled (we want an active Arena), and hosted agents only when the customer sets a
  // positive cap. The risk caps below (daily loss, open margin, leverage, stops) are the
  // real guardrails and always apply regardless of the trade-count cap.
  if (
    increasesRisk &&
    spec.limits.maxTradesPerDay > 0 &&
    ctx.riskIncreasesToday >= spec.limits.maxTradesPerDay
  ) {
    return fail(
      "daily_trade_cap",
      `maxTradesPerDay ${spec.limits.maxTradesPerDay} reached`,
    );
  }

  // Deny-list: an open on a blocked symbol is rejected up front (deny wins over
  // the watchlist). PM opens use a market slug, not a coin symbol, so skip them.
  if (action.type === "futures_open" || action.type === "spot_order") {
    const blocklist = spec.risk.blocklist;
    if (Array.isArray(blocklist) && blocklist.length > 0) {
      const sym = action.symbol.toUpperCase();
      if (blocklist.some((b) => b.toUpperCase() === sym)) {
        return fail("blocked_symbol", `${action.symbol} is on the deny-list`);
      }
    }
  }

  // Once per candle (triggerPolicy.oncePerCandle): this coin's latest closed
  // candle was already judged, so new exposure waits for the next one.
  if (
    increasesRisk &&
    (action.type === "futures_open" || action.type === "spot_order") &&
    observation.restingCoins?.includes(baseSymbol(action.symbol))
  ) {
    return fail(
      "candle_already_judged",
      `you already judged ${action.symbol}'s latest closed candle; a new entry waits for the next one`,
    );
  }

  // Direction constraint (2026-08-24): a strategy's side restriction is a HARD
  // cap, not prose-obedience. Live incident: a short-only fade agent opened
  // two momentum LONGS when the flagged-setups act-pressure outweighed its
  // prose. Closes/SL-TP/cancels are never direction-gated — reducing or
  // protecting an existing position is not a directional bet.
  const direction = spec.risk.direction;
  if (direction) {
    if (action.type === "futures_open") {
      if (direction === "short_only" && action.side !== "short") {
        return fail(
          "direction_constraint",
          `direction ${direction}: futures_open side must be "short", got "${action.side}"`,
        );
      }
      if (direction === "long_only" && action.side !== "long") {
        return fail(
          "direction_constraint",
          `direction ${direction}: futures_open side must be "long", got "${action.side}"`,
        );
      }
    }
    // Spot buys are long exposure; a short_only agent must not accumulate
    // them. Spot sells reduce a holding and stay allowed.
    if (
      action.type === "spot_order" &&
      direction === "short_only" &&
      action.side === "buy"
    ) {
      return fail(
        "direction_constraint",
        `direction ${direction}: spot buys are long exposure`,
      );
    }
  }

  if (action.type === "futures_open") {
    // Daily realized-loss stop: once today's loss hits the cap, open no new risk.
    if (
      spec.limits.maxDailyLossMusd > 0 &&
      ctx.realizedLossTodayMusd >= spec.limits.maxDailyLossMusd
    ) {
      return fail(
        "daily_loss_cap",
        `today's realized loss ${ctx.realizedLossTodayMusd} >= ${spec.limits.maxDailyLossMusd}`,
      );
    }

    const entry = observation.watch.find(
      (w) => w.symbol.toUpperCase() === action.symbol.toUpperCase(),
    );
    if (!entry)
      return fail("unknown_symbol", `${action.symbol} is not on the watchlist`);
    if (!entry.coinId)
      return fail(
        "unresolved_symbol",
        `${action.symbol} did not resolve to a coin`,
      );
    const outsideUniverse = universeEntryBlock(spec, entry);
    if (outsideUniverse)
      return fail("outside_universe", `${action.symbol} is ${outsideUniverse}`);

    // A futures_open on a symbol you ALREADY hold is treated as an ADD by the
    // server, which REJECTS any SL/TP on an add (sl_tp_not_supported_on_add) and
    // fails the whole open — the single biggest rejection class (e.g. Sam 61/61).
    // Catch it here with an actionable reason: manage triggers on the held
    // position via futures_set_sltp instead of re-opening with SL/TP. (Relies on
    // the observation now carrying a populated `symbol` per position.)
    const heldSame = (observation.openPositions ?? []).find(
      (p) =>
        p.venue === "futures" &&
        (p.status ?? "open") === "open" &&
        (p.symbol ?? "").toUpperCase() === action.symbol.toUpperCase(),
    );
    if (
      heldSame &&
      (action.stopLossPrice != null || action.takeProfitPrice != null)
    ) {
      return fail(
        "add_cannot_carry_sltp",
        `already hold a ${action.symbol} futures position (#${heldSame.id}); the server rejects SL/TP on an add — manage triggers with futures_set_sltp on positionId ${heldSame.id}`,
      );
    }

    if (action.leverage > spec.risk.maxLeverage) {
      return fail(
        "leverage_exceeds_cap",
        `leverage ${action.leverage} > cap ${spec.risk.maxLeverage}`,
      );
    }
    if (action.leverage > SERVER_MAX_LEVERAGE) {
      return fail(
        "leverage_exceeds_server",
        `leverage ${action.leverage} > server cap ${SERVER_MAX_LEVERAGE}`,
      );
    }
    if (action.marginMusd > spec.risk.perTradeMarginMusd) {
      return fail(
        "margin_exceeds_cap",
        `margin ${action.marginMusd} > cap ${spec.risk.perTradeMarginMusd}`,
      );
    }
    // Aggregate exposure ceiling (existing open margin + this cycle) — the cap
    // that perTradeMargin × maxConcurrentPositions would otherwise blow past.
    if (
      ctx.openMarginMusd + action.marginMusd >
      spec.limits.maxOpenMarginMusd
    ) {
      return fail(
        "open_margin_exceeds_cap",
        `open margin ${ctx.openMarginMusd} + ${action.marginMusd} > ${spec.limits.maxOpenMarginMusd}`,
      );
    }
    if (ctx.openCount >= spec.risk.maxConcurrentPositions) {
      return fail(
        "max_positions",
        `already ${ctx.openCount} open >= ${spec.risk.maxConcurrentPositions}`,
      );
    }
    if (
      ctx.cashAvailableMusd != null &&
      action.marginMusd > ctx.cashAvailableMusd
    ) {
      return fail(
        "insufficient_balance",
        `margin ${action.marginMusd} > available ${ctx.cashAvailableMusd}`,
      );
    }
    // NOTE: minConfidence keys on the model's SELF-REPORTED confidence — a
    // cooperation hint, NOT an injection-resistant control. The hard caps above
    // (which come from the spec, never the observation) are what actually bind.
    if (
      (action.confidence ?? ctx.decisionConfidence ?? 0) <
      spec.abstention.minConfidence
    ) {
      return fail(
        "below_min_confidence",
        `confidence ${action.confidence ?? 0} < min ${spec.abstention.minConfidence}`,
      );
    }
    // A multiple needs a stop on every new position. Adds retain the old levels.
    const needsTarget =
      spec.risk.targetR !== undefined && heldSame?.side !== action.side;
    if (spec.risk.requireStopLoss || needsTarget) {
      const sl = action.stopLossPrice;
      if (sl == null || !Number.isFinite(sl) || sl <= 0) {
        return fail(
          "missing_stop_loss",
          needsTarget
            ? "targetR needs a valid stopLossPrice on a new position"
            : "requireStopLoss is set but no valid (finite, positive) stopLossPrice was proposed",
        );
      }
      // Side-aware corridor: a long's stop must be BELOW entry, a short's ABOVE.
      // A wrong-side "stop" is a dead trigger that never protects.
      const e = ctx.quote?.entryPrice;
      if (typeof e === "number" && Number.isFinite(e)) {
        if (action.side === "long" && sl >= e) {
          return fail(
            "stop_loss_wrong_side",
            `long stop ${sl} must be below entry ${e}`,
          );
        }
        if (action.side === "short" && sl <= e) {
          return fail(
            "stop_loss_wrong_side",
            `short stop ${sl} must be above entry ${e}`,
          );
        }
      }
    }
    const stopFloor = stopTooClose(action, spec, ctx.quote?.entryPrice, entry);
    if (stopFloor) return fail("stop_too_close", stopFloor);
    // Take-profit must sit on the PROFIT side of entry, mirroring the server rule
    // (long: TP above mark; short: below). A wrong-side TP makes the server reject
    // the ENTIRE open (take_profit_not_above_mark / take_profit_not_below_mark) so
    // NO trade is placed at all — the biggest silent missed-trade failure after
    // the add case. Catch it here so the model gets a clear, self-correctable
    // reason (and, with markPrice now in the observation, stops producing it).
    {
      const tp = action.takeProfitPrice;
      const e = ctx.quote?.entryPrice;
      if (
        tp != null &&
        Number.isFinite(tp) &&
        tp > 0 &&
        typeof e === "number" &&
        Number.isFinite(e)
      ) {
        if (action.side === "long" && tp <= e) {
          return fail(
            "take_profit_wrong_side",
            `long take-profit ${tp} must be above entry ${e}`,
          );
        }
        if (action.side === "short" && tp >= e) {
          return fail(
            "take_profit_wrong_side",
            `short take-profit ${tp} must be below entry ${e}`,
          );
        }
      }
    }
    if (!ctx.quote)
      return fail(
        "missing_quote",
        "no quote evidence was fetched for this open",
      );
    if (!ctx.quote.eligible) {
      return fail(
        "quote_ineligible",
        `quote blocked: ${JSON.stringify(ctx.quote.blockReasons ?? [])}`,
      );
    }
    // FAIL-CLOSED: a missing freshness block is treated as not-fresh.
    if (!ctx.quote.freshness || ctx.quote.freshness.status !== "fresh") {
      return fail(
        "stale_quote",
        `quote freshness ${ctx.quote.freshness?.status ?? "missing"} (need fresh)`,
      );
    }
    return ok();
  }

  if (action.type === "futures_close" || action.type === "futures_set_sltp") {
    const pos = observation.openPositions.find(
      (p) => p.id === action.positionId && p.venue === "futures",
    );
    if (!pos)
      return fail(
        "unknown_position",
        `no open futures position ${action.positionId}`,
      );
    if (runsAlone(spec.risk, pos))
      return fail(
        "held_to_stop_or_target",
        `position ${pos.id} runs to its stop ${pos.stopLossPrice}, its target ${pos.takeProfitPrice} or its time limit (risk.holdToStopOrTarget); it is not closed or changed by hand`,
      );
    // No double-acting on the same position within one cycle.
    if (ctx.targetedPositionIds.includes(action.positionId)) {
      return fail(
        "position_already_targeted",
        `position ${action.positionId} already acted on this cycle`,
      );
    }
    if (action.type === "futures_set_sltp") {
      const hasTrigger = [action.stopLossPrice, action.takeProfitPrice].some(
        (v) => typeof v === "number" && Number.isFinite(v) && v > 0,
      );
      if (!hasTrigger) {
        return fail(
          "sltp_no_op",
          "futures_set_sltp must set at least one positive stopLossPrice or takeProfitPrice",
        );
      }
      const update = validateTriggerUpdate(action, pos);
      if (!update.valid) return update;
      const tooClose = stopMovedTooClose(action, pos, spec, observation.watch);
      return tooClose ? fail("stop_too_close", tooClose) : ok();
    }
    return ok();
  }

  if (action.type === "spot_order") {
    const entry = observation.watch.find(
      (w) => w.symbol.toUpperCase() === action.symbol.toUpperCase(),
    );
    if (!entry)
      return fail("unknown_symbol", `${action.symbol} is not on the watchlist`);
    if (!entry.coinId)
      return fail(
        "unresolved_symbol",
        `${action.symbol} did not resolve to a coin`,
      );
    if (action.side === "buy") {
      const outside = universeEntryBlock(spec, entry);
      if (outside)
        return fail("outside_universe", `${action.symbol} is ${outside}`);
    }
    if (
      action.orderType === "limit" &&
      !(typeof action.limitPrice === "number" && action.limitPrice > 0)
    ) {
      return fail(
        "missing_limit_price",
        "a limit order needs a positive limitPrice",
      );
    }
    if (
      action.orderType === "stop" &&
      !(typeof action.stopPrice === "number" && action.stopPrice > 0)
    ) {
      return fail(
        "missing_stop_price",
        "a stop order needs a positive stopPrice",
      );
    }
    // A BUY opens new risk: daily-loss stop, confidence, per-trade notional, cash.
    if (action.side === "buy") {
      if (
        spec.limits.maxDailyLossMusd > 0 &&
        ctx.realizedLossTodayMusd >= spec.limits.maxDailyLossMusd
      ) {
        return fail(
          "daily_loss_cap",
          `today's realized loss ${ctx.realizedLossTodayMusd} >= ${spec.limits.maxDailyLossMusd}`,
        );
      }
      if (
        (action.confidence ?? ctx.decisionConfidence ?? 0) <
        spec.abstention.minConfidence
      ) {
        return fail(
          "below_min_confidence",
          `confidence ${action.confidence ?? 0} < min ${spec.abstention.minConfidence}`,
        );
      }
      // Size the BUY with the SAME helper the runner uses to decrement cash, so
      // the gate and the running-cash accounting never diverge. FAIL CLOSED: an
      // unpriced market buy (server quote omits executionPrice/estimatedCostMusd)
      // yields undefined -> reject. The old `cost != null && ...` guards SKIPPED
      // both caps in that case (notional + balance), a fail-open we must not keep.
      const cost = spotBuyCost(action, ctx.quote);
      if (!(typeof cost === "number" && cost > 0)) {
        return fail(
          "missing_quote_price",
          "cannot size spot buy notional without a price",
        );
      }
      if (cost > spec.risk.perTradeMarginMusd) {
        return fail(
          "notional_exceeds_cap",
          `spot notional ${cost} > per-trade cap ${spec.risk.perTradeMarginMusd}`,
        );
      }
      if (ctx.cashAvailableMusd != null && cost > ctx.cashAvailableMusd) {
        return fail(
          "insufficient_balance",
          `spot cost ${cost} > available ${ctx.cashAvailableMusd}`,
        );
      }
    }
    if (!ctx.quote)
      return fail(
        "missing_quote",
        "no quote evidence was fetched for this spot order",
      );
    if (!ctx.quote.eligible) {
      return fail(
        "quote_ineligible",
        `quote blocked: ${JSON.stringify(ctx.quote.blockReasons ?? [])}`,
      );
    }
    if (!ctx.quote.freshness || ctx.quote.freshness.status !== "fresh") {
      return fail(
        "stale_quote",
        `quote freshness ${ctx.quote.freshness?.status ?? "missing"} (need fresh)`,
      );
    }
    return ok();
  }

  if (action.type === "spot_cancel") {
    const o = observation.openOrders.find((x) => x.id === action.orderId);
    if (!o)
      return fail("unknown_order", `no open spot order ${action.orderId}`);
    if (ctx.targetedOrderIds.includes(action.orderId)) {
      return fail(
        "order_already_targeted",
        `order ${action.orderId} already cancelled this cycle`,
      );
    }
    return ok();
  }

  if (action.type === "pm_open") {
    if (
      spec.limits.maxDailyLossMusd > 0 &&
      ctx.realizedLossTodayMusd >= spec.limits.maxDailyLossMusd
    ) {
      return fail(
        "daily_loss_cap",
        `today's realized loss ${ctx.realizedLossTodayMusd} >= ${spec.limits.maxDailyLossMusd}`,
      );
    }
    // The model may only open a market that DISCOVERY surfaced this cycle — no
    // hallucinated source/slug. (source/slug are lowercased; outcome is exact.)
    const mkt = observation.pmMarkets.find(
      (m) =>
        m.source === action.source.toLowerCase() &&
        m.slug === action.slug.toLowerCase() &&
        m.outcomeExternalMarketId === action.outcomeExternalMarketId,
    );
    if (!mkt) {
      return fail(
        "pm_market_not_discovered",
        `${action.source}/${action.slug} is not in the discovered PM markets`,
      );
    }
    const perEventCap = spec.risk.pmMaxOpenPerEvent;
    if (perEventCap !== undefined) {
      if (
        typeof perEventCap !== "number" ||
        !Number.isInteger(perEventCap) ||
        perEventCap < 1
      ) {
        return fail(
          "pm_event_cap_invalid",
          `risk.pmMaxOpenPerEvent ${JSON.stringify(perEventCap)} is not a whole number of at least 1`,
        );
      }
      const key = pmEventKey(mkt.source, mkt.slug);
      const held = observation.pmPositions.filter(
        (p) =>
          (p.status ?? "open") === "open" &&
          p.source !== undefined &&
          p.slug !== undefined &&
          pmEventKey(p.source, p.slug) === key,
      ).length;
      const thisCycle = (ctx.pmEventsOpenedThisCycle ?? []).filter(
        (k) => k === key,
      ).length;
      if (held + thisCycle >= perEventCap) {
        return fail(
          "pm_event_cap",
          `${held + thisCycle} open bet(s) on ${key} >= per-event cap ${perEventCap}`,
        );
      }
    }
    const coinHorizonCap = spec.risk.pmMaxOpenPerCoinHorizon;
    if (coinHorizonCap !== undefined) {
      if (
        typeof coinHorizonCap !== "number" ||
        !Number.isInteger(coinHorizonCap) ||
        coinHorizonCap < 1 ||
        coinHorizonCap > 50
      ) {
        return fail(
          "pm_coin_horizon_cap_invalid",
          `risk.pmMaxOpenPerCoinHorizon ${JSON.stringify(coinHorizonCap)} is not a whole number from 1 to 50`,
        );
      }
      const refMs = pmReferenceMs(observation.asOf, ctx.nowMs);
      const candidate = pmCoinHorizonOf(mkt, refMs);
      // Unknown coin or end: never grouped, never blocked.
      if (candidate) {
        const near = (endMs: number) =>
          Math.abs(endMs - candidate.endMs) <= PM_COIN_HORIZON_WINDOW_MS;
        for (const coin of candidate.coins) {
          const held = observation.pmPositions.filter((p) => {
            if ((p.status ?? "open") !== "open") return false;
            const h = pmCoinHorizonOf(p, refMs);
            return !!h && h.coins.includes(coin) && near(h.endMs);
          }).length;
          const thisCycle = (ctx.pmCoinHorizonsOpenedThisCycle ?? []).filter(
            (h) => h.coins.includes(coin) && near(h.endMs),
          ).length;
          if (held + thisCycle >= coinHorizonCap) {
            return fail(
              "pm_coin_horizon_cap",
              `${held + thisCycle} open bet(s) on ${coin} ending within 24 h of ${new Date(candidate.endMs).toISOString()} >= per-coin-horizon cap ${coinHorizonCap}`,
            );
          }
        }
      }
    }
    const closeCutoff = spec.risk.pmMinMinutesToClose;
    if (closeCutoff !== undefined) {
      if (
        typeof closeCutoff !== "number" ||
        !Number.isFinite(closeCutoff) ||
        closeCutoff < 0
      ) {
        return fail(
          "pm_close_cutoff_invalid",
          `risk.pmMinMinutesToClose ${JSON.stringify(closeCutoff)} is not a non-negative number`,
        );
      }
      // Only a KNOWN close can trip the cutoff: venues publish null/sentinel
      // end dates, and an unparseable one is unknown, never "closing now".
      const endMs = mkt.endDate ? Date.parse(mkt.endDate) : NaN;
      const refMs = Math.max(
        ...[Date.parse(observation.asOf), ctx.nowMs ?? NaN].filter((t) =>
          Number.isFinite(t),
        ),
      );
      if (Number.isFinite(endMs) && Number.isFinite(refMs)) {
        const minutesLeft = (endMs - refMs) / 60_000;
        if (minutesLeft < closeCutoff) {
          return fail(
            "pm_closes_too_soon",
            `market closes in ${minutesLeft.toFixed(1)} min, inside the ${closeCutoff} min cutoff`,
          );
        }
      }
    }
    if (action.stakeMusd < PM_MIN_STAKE_MUSD) {
      return fail(
        "pm_stake_below_min",
        `stake ${action.stakeMusd} < $${PM_MIN_STAKE_MUSD} minimum`,
      );
    }
    if (action.stakeMusd > spec.risk.perTradeMarginMusd) {
      return fail(
        "pm_stake_exceeds_cap",
        `stake ${action.stakeMusd} > per-trade cap ${spec.risk.perTradeMarginMusd}`,
      );
    }
    if (
      ctx.cashAvailableMusd != null &&
      action.stakeMusd > ctx.cashAvailableMusd
    ) {
      return fail(
        "insufficient_balance",
        `stake ${action.stakeMusd} > available ${ctx.cashAvailableMusd}`,
      );
    }
    if (
      (action.confidence ?? ctx.decisionConfidence ?? 0) <
      spec.abstention.minConfidence
    ) {
      return fail(
        "below_min_confidence",
        `confidence ${action.confidence ?? 0} < min ${spec.abstention.minConfidence}`,
      );
    }
    if (!ctx.quote)
      return fail(
        "missing_quote",
        "no quote evidence was fetched for this PM open",
      );
    if (!ctx.quote.eligible) {
      return fail(
        "quote_ineligible",
        `quote blocked: ${JSON.stringify(ctx.quote.blockReasons ?? [])}`,
      );
    }
    if (!ctx.quote.freshness || ctx.quote.freshness.status !== "fresh") {
      return fail(
        "stale_quote",
        `quote freshness ${ctx.quote.freshness?.status ?? "missing"} (need fresh)`,
      );
    }
    // Hard entry-price floor (opt-in, 2026-09-24): compares the CHOSEN
    // outcome's raw market probability at entry (the quote's entryProbability,
    // points) with risk.pmMinEntryProbabilityPct. Fees are deliberately left
    // out: a 19-point outcome fails a 20-point floor even when fees push its
    // all-in cost above 20 (fees belong to the edge check below). No
    // discovery-price fallback: with a floor set and no finite quoted
    // probability the open is rejected, never waved through.
    const entryFloor = spec.risk.pmMinEntryProbabilityPct;
    if (entryFloor !== undefined) {
      // A present-but-invalid floor never silently means "no floor".
      if (
        typeof entryFloor !== "number" ||
        !Number.isFinite(entryFloor) ||
        entryFloor < 0 ||
        entryFloor > 100
      ) {
        return fail(
          "pm_entry_floor_invalid",
          `risk.pmMinEntryProbabilityPct ${JSON.stringify(entryFloor)} is not a number between 0 and 100`,
        );
      }
      const market = ctx.quote.entryProbability;
      if (
        typeof market !== "number" ||
        !Number.isFinite(market) ||
        market < 0 ||
        market > 100
      ) {
        return fail(
          "pm_entry_price_unavailable",
          `entry floor ${entryFloor}pt is set but the quote carries no usable market probability for the chosen outcome (${JSON.stringify(market ?? null)})`,
        );
      }
      if (market + 1e-9 < entryFloor) {
        const stake = ctx.quote.stakeMusd;
        const shares = ctx.quote.sharesEstimate;
        const cost =
          typeof stake === "number" &&
          typeof shares === "number" &&
          stake > 0 &&
          shares > 0
            ? ` (fee-inclusive cost ${((stake / shares) * 100).toFixed(1)}pt)`
            : "";
        return fail(
          "pm_entry_below_floor",
          `market ${market.toFixed(1)}pt is below the ${entryFloor}pt entry floor for the chosen outcome${cost}`,
        );
      }
    }
    // Forecast consistency. By prompt contract forecastProbability is the
    // model's own probability (1-99) that the outcome IT IS BACKING wins, so
    // buying that outcome only makes sense when the forecast clears what the
    // market charges for it. A forecast is optional unless a configured edge
    // rule requires one; a present forecast must satisfy the enforced rules.
    // The API's entryProbability is the RAW mid, and executionModel's effective
    // probability excludes fee. Total stake / net shares is the fee-inclusive
    // break-even cost. Do not guess units or fall back to a discovery mid.
    const maxEdge = spec.risk.pmMaxEdgePoints;
    if (!ctx.mechanical && maxEdge !== undefined) {
      if (
        typeof maxEdge !== "number" ||
        !Number.isFinite(maxEdge) ||
        maxEdge < 0 ||
        maxEdge > 100
      ) {
        return fail(
          "pm_max_edge_invalid",
          `risk.pmMaxEdgePoints ${JSON.stringify(maxEdge)} is not a number between 0 and 100`,
        );
      }
      // An overconfidence cap cannot be checked against a missing number.
      if (action.forecastProbability == null) {
        return fail(
          "pm_forecast_required",
          `risk.pmMaxEdgePoints ${maxEdge} needs forecastProbability on every pm_open`,
        );
      }
    }
    const edgeGapPct = spec.risk.pmMinEdgeGapPct;
    if (!ctx.mechanical && edgeGapPct !== undefined) {
      if (
        typeof edgeGapPct !== "number" ||
        !Number.isFinite(edgeGapPct) ||
        edgeGapPct < 0 ||
        edgeGapPct > 100
      ) {
        return fail(
          "pm_edge_gap_invalid",
          `risk.pmMinEdgeGapPct ${JSON.stringify(edgeGapPct)} is not a number between 0 and 100`,
        );
      }
      // An edge rule cannot be checked against a missing number.
      if (action.forecastProbability == null) {
        return fail(
          "pm_forecast_required",
          `risk.pmMinEdgeGapPct ${edgeGapPct} needs forecastProbability on every pm_open`,
        );
      }
    }
    if (!ctx.mechanical && action.forecastProbability != null) {
      const stake = ctx.quote.stakeMusd;
      const shares = ctx.quote.sharesEstimate;
      const entryPct =
        typeof stake === "number" &&
        Number.isFinite(stake) &&
        stake > 0 &&
        stake === action.stakeMusd &&
        typeof shares === "number" &&
        Number.isFinite(shares) &&
        shares > 0
          ? (stake / shares) * 100
          : NaN;
      if (!Number.isFinite(entryPct) || entryPct <= 0) {
        return fail(
          "pm_quote_cost_unavailable",
          "forecast edge requires a matching stake and positive finite net share estimate",
        );
      }
      const edge = action.forecastProbability - entryPct;
      // A cost over 100 is possible; do not clamp an uneconomic quote into range.
      if (edge + 1e-9 < PM_MIN_FORECAST_EDGE_POINTS) {
        return fail(
          "forecast_no_positive_edge",
          `forecast ${action.forecastProbability} vs entry ${entryPct.toFixed(1)} = ${edge.toFixed(1)}pt edge, under the ${PM_MIN_FORECAST_EDGE_POINTS}pt minimum`,
        );
      }
      if (maxEdge !== undefined && edge > maxEdge + 1e-9) {
        return fail(
          "pm_edge_overconfident",
          `forecast ${action.forecastProbability} vs entry ${entryPct.toFixed(1)} = ${edge.toFixed(1)}pt edge, over the ${maxEdge}pt cap`,
        );
      }
      if (edgeGapPct !== undefined) {
        const required = requiredGapEdgePoints(entryPct, edgeGapPct);
        if (edge + 1e-9 < required) {
          return fail(
            "pm_edge_below_gap_rule",
            `forecast ${action.forecastProbability} vs entry ${entryPct.toFixed(1)} = ${edge.toFixed(1)}pt edge, under the ${required.toFixed(1)}pt required by ${edgeGapPct}% of the gap to 100`,
          );
        }
      }
    }
    if (thesisContradictsOutcome(action.thesis?.summary, mkt.outcomeName)) {
      return fail(
        "thesis_action_conflict",
        `thesis bets against ${mkt.outcomeName}, which this action buys`,
      );
    }
    return ok();
  }

  return fail("unknown_action", "unsupported action type");
}
