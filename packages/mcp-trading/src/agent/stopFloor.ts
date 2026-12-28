// The closest stop an agent may set on a new futures entry, in percent of the
// price: risk.minStopDistancePct, or risk.minStopDistanceAtr times the coin's
// own atr14, whichever is wider. One place, so the printed limit, the check at
// entry and the exit level of the thesis always agree. A closer stop is moved
// out to the limit instead of costing the trade.

import type {
  AgentSpec,
  ProposedAction,
  StopRepair,
  WatchEntry,
} from "./types.js";

export type StopFloorRisk = Pick<
  AgentSpec["risk"],
  "minStopDistancePct" | "minStopDistanceAtr"
>;

/** The price moves between the observation and the quote; allow that much. */
export const STOP_FLOOR_SLACK = 0.95;

export const hasStopFloor = (risk: StopFloorRisk): boolean =>
  risk.minStopDistancePct !== undefined ||
  risk.minStopDistanceAtr !== undefined;

/** The setting in words, for prompts: "2%", "6 x atr14" or both. */
export function stopFloorLabel(risk: StopFloorRisk): string {
  const parts = [
    ...(risk.minStopDistancePct !== undefined
      ? [`${risk.minStopDistancePct}%`]
      : []),
    ...(risk.minStopDistanceAtr !== undefined
      ? [`${risk.minStopDistanceAtr} x atr14`]
      : []),
  ];
  return parts.length === 2
    ? `${parts[0]} or ${parts[1]}, whichever is wider`
    : (parts[0] ?? "");
}

const positive = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v > 0;

/**
 * The floor for one coin. `problem` closes the gate: a corrupt setting or a
 * missing atr14 must never read as "no floor". Undefined = no floor, or no
 * price to measure from.
 */
export function stopFloorOf(
  risk: StopFloorRisk,
  entry: Pick<WatchEntry, "indicators"> | undefined,
  price: number | undefined,
): { pct: number; by: string } | { problem: string } | undefined {
  const { minStopDistancePct: pct, minStopDistanceAtr: times } = risk;
  for (const [name, v] of [
    ["risk.minStopDistancePct", pct],
    ["risk.minStopDistanceAtr", times],
  ] as const)
    if (v !== undefined && !positive(v))
      return {
        problem: `${name} ${JSON.stringify(v)} is not a positive number`,
      };
  if (!hasStopFloor(risk) || !positive(price)) return undefined;
  const fixed =
    pct === undefined
      ? undefined
      : { pct, by: `risk.minStopDistancePct ${pct}` };
  if (times === undefined) return fixed;
  const atr = entry?.indicators?.atr14;
  if (!positive(atr))
    return {
      problem:
        "atr14 is not available for this coin, so risk.minStopDistanceAtr cannot be checked",
    };
  const ranged = {
    pct: ((times * atr) / price) * 100,
    by: `risk.minStopDistanceAtr ${times} x atr14 ${atr}`,
  };
  return fixed && fixed.pct >= ranged.pct ? fixed : ranged;
}

/** A moved stop stands a little beyond the limit, so that the price may move on
 * its way to the quote. */
const MOVED_STOP_ROOM = 1.05;
const MIN_MARGIN_MUSD = 10;

/**
 * Moves the stop of a new futures position out to the agent's smallest distance.
 * The target moves by the same factor, so the trade keeps its reward for the
 * risk. Without a sizing policy the margin shrinks by it too: the stop costs
 * what it cost before. With a policy (`resizes`) the runner sizes by the stop.
 * Undefined = nothing to move; a stop on the wrong side is the validator's.
 */
export function moveStopOut(
  action: Extract<ProposedAction, { type: "futures_open" }>,
  risk: StopFloorRisk & Pick<AgentSpec["risk"], "targetR">,
  entry: Pick<WatchEntry, "indicators" | "priceUsd"> | undefined,
  resizes: boolean,
):
  | { action: typeof action; repair: StopRepair; belowMinimum: boolean }
  | undefined {
  const price = entry?.priceUsd;
  const stop = action.stopLossPrice;
  const floor = stopFloorOf(risk, entry, price);
  if (!floor || "problem" in floor || !positive(price) || !positive(stop))
    return undefined;
  const long = action.side === "long";
  const distance = long ? price - stop : stop - price;
  const limit = (floor.pct / 100) * price;
  if (distance <= 0 || distance >= limit * STOP_FLOOR_SLACK) return undefined;
  const away = limit * MOVED_STOP_ROOM;
  if (long && away >= price) return undefined;
  const moved = stopLimit(
    long ? price - away : price + away,
    long ? "down" : "up",
  );
  const factor = Math.abs(price - moved) / distance;
  const target = action.takeProfitPrice;
  const reach =
    positive(target) && (long ? target > price : target < price)
      ? Math.abs(target - price) * factor
      : undefined;
  const out = { ...action, stopLossPrice: moved };
  if (risk.targetR === undefined && reach !== undefined) {
    // A short's target cannot lie below zero: the runner then sets one itself.
    if (long || reach < price)
      out.takeProfitPrice = long ? price + reach : price - reach;
    else delete out.takeProfitPrice;
  }
  // A minimum ticket is not permission to increase the requested stop loss.
  // A capital policy, if present, computes its own size and minimum next.
  if (!resizes)
    out.marginMusd = Math.floor((action.marginMusd / factor) * 100) / 100;
  return {
    action: out,
    belowMinimum: !resizes && out.marginMusd < MIN_MARGIN_MUSD,
    repair: {
      requestedStopLossPrice: stop,
      appliedStopLossPrice: moved,
      requestedTakeProfitPrice: positive(target) ? target : null,
      requestedMarginMusd: action.marginMusd,
      minDistance: floor.by,
    },
  };
}

/** Five significant digits, rounded away from the price: always accepted. */
export function stopLimit(value: number, direction: "down" | "up"): number {
  const step = 10 ** (Math.floor(Math.log10(value)) - 4);
  const n = value / step;
  return Number(
    ((direction === "down" ? Math.floor(n) : Math.ceil(n)) * step).toPrecision(
      5,
    ),
  );
}
