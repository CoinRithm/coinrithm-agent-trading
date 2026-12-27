// The coins that meet the agent's whole entry rule right now, with the prices an
// entry needs: the closest stop and the nearest target the runner accepts. A
// model copies a printed number far better than it works one out. An entry there
// is no room for comes back with its reason instead, so that no model call is
// spent on a trade the runner would refuse.

import {
  capitalBudgetOf,
  prepareCapitalAction,
  usesCapitalSizing,
} from "./capitalSizing.js";
import { buildFuturesCapacity } from "./prompt.js";
import { stopFloorOf, stopLimit } from "./stopFloor.js";
import type { AgentSpec, Observation, SetupSignal } from "./types.js";

export interface EntryCandidate {
  symbol: string;
  side: "long" | "short";
  price: number;
  /** With a minimum stop distance: the closest stop that is accepted. */
  stopLossPrice?: number;
  stopPct?: number;
  /** 1x fits the minimum margin where the cap does not. Advice only. */
  suggestedLeverage?: 1;
  /** With a reward:risk floor: the nearest target that is accepted. */
  takeProfitPrice?: number;
  /** What the runner measured for each condition. */
  note: string;
}
export interface NoRoom {
  symbol: string;
  side: "long" | "short";
  reason: string;
}

/**
 * The futures fee per side. The quote names the real one, and the runner moves a
 * target that turns out too close; this only makes that rare.
 */
const FEE = 5 / 10_000;

export function entryCandidates(
  spec: AgentSpec,
  observation: Observation,
): { candidates: EntryCandidate[]; noRoom: NoRoom[] } {
  const candidates: EntryCandidate[] = [];
  const noRoom: NoRoom[] = [];
  if (!spec.venues.includes("futures")) return { candidates, noRoom };
  const capacity = buildFuturesCapacity(spec, observation);
  const full =
    capacity.slotsLeft === 0
      ? "max_positions"
      : capacity.marginHeadroomMusd <= 0
        ? "open_margin_exceeds_cap"
        : undefined;
  for (const flag of observation.setups) {
    if (!isRuleFlag(flag)) continue;
    const side = flag.bias === "short" ? "short" : "long";
    const entry = observation.watch.find((w) => w.symbol === flag.symbol);
    const found = full ?? entryPrices(spec, observation, entry, side);
    if (typeof found === "string")
      noRoom.push({ symbol: flag.symbol, side, reason: found });
    else
      candidates.push({
        symbol: flag.symbol,
        side,
        ...found,
        note: flag.note.replace(/^every entry condition holds: /, ""),
      });
  }
  return { candidates, noRoom };
}

export const isRuleFlag = (flag: SetupSignal): boolean =>
  flag.kind === "entry_rule" && flag.held === undefined;

/** The prices of one entry, or why the runner would refuse it. */
function entryPrices(
  spec: AgentSpec,
  observation: Observation,
  entry: Observation["watch"][number] | undefined,
  side: "long" | "short",
):
  | Pick<
      EntryCandidate,
      | "price"
      | "stopLossPrice"
      | "stopPct"
      | "takeProfitPrice"
      | "suggestedLeverage"
    >
  | string {
  const price = entry?.priceUsd;
  if (entry === undefined || price === undefined || !(price > 0))
    return "no_price";
  const up = side === "long" ? 1 : -1;
  const floor = stopFloorOf(spec.risk, entry, price);
  if (floor && ("problem" in floor || floor.pct >= 100))
    return "stop_distance_unavailable";
  const stopLossPrice = floor
    ? stopLimit(
        price * (1 - (up * floor.pct) / 100),
        side === "long" ? "down" : "up",
      )
    : undefined;
  const budget = capitalBudgetOf(observation);
  const checkAt = (leverage: number) =>
    prepareCapitalAction(
      {
        type: "futures_open",
        symbol: entry.symbol,
        side,
        leverage,
        marginMusd: spec.risk.perTradeMarginMusd,
        stopLossPrice: stopLossPrice ?? price * (1 - up * 0.05),
      },
      spec,
      observation,
      budget,
    );
  const atCap = checkAt(spec.risk.maxLeverage);
  // A fixed risk budget can give less than the minimum margin at the cap.
  // Lower leverage leaves more margin at the same stop and risk limit.
  const retry =
    atCap.rejection === "capital_ticket_below_minimum" &&
    spec.risk.maxLeverage > 1;
  const sized = retry ? checkAt(1) : atCap;
  if (sized.rejection) return sized.rejection;
  const hint = retry ? { suggestedLeverage: 1 as const } : {};
  const ratio = usesCapitalSizing(spec)
    ? spec.capitalSizing?.minRewardRisk
    : undefined;
  if (!floor || stopLossPrice === undefined || ratio === undefined)
    return {
      price,
      ...hint,
      ...(floor ? { stopLossPrice, stopPct: floor.pct } : {}),
    };
  // The same sum as repairFuturesTakeProfit, per mUSD of position: the target
  // pays `ratio` times the loss at the printed (rounded) stop, both fees
  // included.
  const distance = Math.abs(price - stopLossPrice) / price;
  const atRisk = distance + FEE + (1 - up * distance) * FEE;
  const target = (1 + up * (FEE + ratio * atRisk)) / (1 - up * FEE);
  if (!(target > 0)) return "reward_risk_out_of_reach";
  return {
    price,
    ...hint,
    stopLossPrice,
    stopPct: floor.pct,
    takeProfitPrice: stopLimit(price * target, side === "long" ? "up" : "down"),
  };
}
