// Think once per closed candle (triggerPolicy.oncePerCandle, 2026-12-27).
//
// A setup flag stands for as long as its candle is the latest one. Asked every
// few minutes about the same candle, a model says yes sooner or later, so the
// entry becomes a repeated dice roll and an hourly agent trades like a
// five-minute one. With the setting on, a coin's candle gets one look: the
// model may open, change or leave it, then the coin rests until its next
// candle closes. A proposal that was refused or failed may be tried once more
// on the same candle.
// Stops, targets and stated exits do not wait for the model and keep running.
//
// Unknown candle time (no candles, no usable timestamp) never rests a coin.

import { baseSymbol } from "./setups.js";
import type {
  Observation,
  PlannedAction,
  RunState,
  TriggerPolicy,
  WatchEntry,
} from "./types.js";

const MAX_LOOKS = 2;
/** Discovered coins come and go; keep the newest records only. */
const MAX_COINS = 200;

const candleOf = (w: WatchEntry): string | undefined =>
  w.indicatorContext?.asOf;

/** Coins (base symbols) whose latest closed candle was already judged. */
export function restingCoins(
  observation: Observation,
  state: RunState,
  policy: TriggerPolicy,
): string[] {
  if (policy.oncePerCandle !== true) return [];
  const out = new Set<string>();
  for (const w of observation.watch) {
    const key = baseSymbol(w.symbol);
    const at = candleOf(w);
    const seen = state.candleLooks?.[key];
    if (
      at &&
      seen?.at === at &&
      seen.range === w.indicatorContext?.range &&
      seen.looks >= MAX_LOOKS
    )
      out.add(key);
  }
  return [...out];
}

/** The coin an action is about, or undefined for prediction markets. */
function coinOf(
  action: PlannedAction["action"],
  observation: Observation,
): string | undefined {
  if (action.type === "futures_open" || action.type === "spot_order")
    return baseSymbol(action.symbol);
  if (action.type === "futures_close" || action.type === "futures_set_sltp")
    return baseSymbol(
      observation.openPositions.find((p) => p.id === action.positionId)?.symbol,
    );
  return undefined;
}

/**
 * Record one usable decision. Call it only when the model answered: a failed
 * or deferred call saw nothing, so the same candle is offered again.
 */
export function noteCandleLooks(
  state: RunState,
  observation: Observation,
  planned: readonly PlannedAction[] = [],
): void {
  const again = new Set(
    planned
      .filter(
        (p) =>
          !p.accepted || (p.executed === false && p.executionPending !== true),
      )
      .map((p) => coinOf(p.action, observation)),
  );
  // Hosted state is JSONB. Its object key order is unrelated to the order in
  // which coins were judged. Rebuild that order before evicting any record.
  const looks = new Map(
    Object.entries(state.candleLooks ?? {}).sort(
      ([, a], [, b]) => (a.order ?? -1) - (b.order ?? -1),
    ),
  );
  for (const w of observation.watch) {
    const key = baseSymbol(w.symbol);
    const at = candleOf(w);
    if (!at) continue;
    // Different intervals can start at the same timestamp after a pause.
    const range = w.indicatorContext?.range;
    const previous = looks.get(key);
    const used =
      previous?.at === at && previous.range === range ? previous.looks : 0;
    looks.delete(key);
    looks.set(key, { at, range, looks: again.has(key) ? used + 1 : MAX_LOOKS });
  }
  state.candleLooks = Object.fromEntries(
    [...looks]
      .slice(-MAX_COINS)
      .map(([key, look], order) => [key, { ...look, order }]),
  );
}
