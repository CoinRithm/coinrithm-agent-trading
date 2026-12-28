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
import { asReference, referenceSymbols } from "./entryPredicates.js";
import { futuresEntryPreflight } from "./futuresEligibility.js";
import { runsAlone } from "./openTradeRule.js";
import { buildFuturesCapacity } from "./prompt.js";
import { baseSymbol } from "./setups.js";
import { stopFloorOf, stopLimit } from "./stopFloor.js";
import type { AgentSpec, Decision, Observation, SetupSignal } from "./types.js";
import { universeEntryBlock } from "./universe.js";

export interface EntryCandidate {
  symbol: string;
  side: "long" | "short";
  price: number;
  /** With a minimum stop distance: the closest stop that is accepted. */
  stopLossPrice?: number;
  stopPct?: number;
  /** 1x fits the minimum margin where the cap does not. Advice only. */
  suggestedLeverage?: 1;
  /**
   * With a reward:risk floor: the nearest target that is accepted. With
   * risk.targetR: the target the runner sets.
   */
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
    const found =
      refusal(spec, observation, entry, side) ??
      full ??
      entryPrices(spec, observation, entry, side);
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

/** Outside the agent's declared market no venue may open the coin. */
export const OUTSIDE_MARKET = "outside_universe";

/** Why the coin itself is refused, whatever the prices and the free room. */
function refusal(
  spec: AgentSpec,
  observation: Observation,
  entry: Observation["watch"][number] | undefined,
  side: "long" | "short",
): string | undefined {
  if (!entry) return undefined;
  if (universeEntryBlock(spec, entry)) return OUTSIDE_MARKET;
  return futuresEntryPreflight(
    {
      type: "futures_open",
      symbol: entry.symbol,
      side,
      leverage: 1,
      marginMusd: 1,
    },
    observation,
  )?.code;
}

/**
 * The part of a cycle that complete setups need: their coins and whatever the
 * model still has to manage. In a prompt of 45,000 tokens about 14 coins and a
 * dozen bets, small models miss the two lines that matter.
 */
export function entryView(
  spec: AgentSpec,
  observation: Observation,
  candidates: readonly EntryCandidate[],
): Pick<
  Observation,
  | "watch"
  | "references"
  | "setups"
  | "pmMarkets"
  | "universeMovers"
  | "whaleContext"
> {
  const coins = new Set(
    [
      ...candidates,
      ...observation.openPositions.filter((p) => !runsAlone(spec.risk, p)),
      ...observation.openOrders,
      ...(observation.spotHoldings ?? []),
    ].map((coin) => baseSymbol(coin.symbol)),
  );
  const needed = (coin: { symbol: string }) =>
    coins.has(baseSymbol(coin.symbol));
  const watch = observation.watch.filter(needed);
  // The order is checked against this view too, so a coin that a condition
  // measures, Bitcoin most often, stays readable without being up for a trade.
  const measured = referenceSymbols(spec.risk.entryPredicates, watch);
  const references = [
    ...(observation.references ?? []),
    ...observation.watch
      .filter((coin) => measured.includes(coin.symbol.toUpperCase()))
      .map(asReference),
  ];
  return {
    watch,
    ...(references.length > 0 ? { references } : {}),
    setups: observation.setups.filter(needed),
    pmMarkets: [],
    universeMovers: undefined,
    whaleContext: undefined,
  };
}

/**
 * Whether the answer passes over every complete setup without a word about any
 * of them. Leaving one out needs a reason that names it, and a small model now
 * and then answers "no candidates" right below the list.
 */
export function overlooksAll(
  candidates: readonly EntryCandidate[],
  decision: Decision,
): boolean {
  if (candidates.length === 0 || decision.actions.length > 0) return false;
  // As written, because NEAR, LINK and ONE are words as well.
  const said = new Set(
    `${decision.reason ?? ""} ${decision.rationale ?? ""}`.split(
      /[\s,.;:!?()[\]{}'"`/|-]+/,
    ),
  );
  return !candidates.some(
    (c) => said.has(c.symbol) || said.has(baseSymbol(c.symbol)),
  );
}

/** What the model is told when it is asked a second time. */
export const askAgain = (candidates: readonly EntryCandidate[]): string =>
  [
    "ASKED AGAIN: your answer a moment ago opened none of the ENTRY CANDIDATES above and named none of them.",
    `They are complete right now: ${candidates.map((c) => `${c.symbol} ${c.side}`).join(", ")}. The runner measured every entry condition on each of them.`,
    "Answer once more. Open them from the top down with the printed prices, or skip and name in your reason the coin and the headline or cap that speaks against it.",
  ].join("\n");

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
  const multiple = spec.risk.targetR;
  if (
    !floor ||
    stopLossPrice === undefined ||
    (ratio === undefined && multiple === undefined)
  )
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
  const targets = [
    ...(ratio === undefined
      ? []
      : [(1 + up * (FEE + ratio * atRisk)) / (1 - up * FEE)]),
    ...(multiple === undefined ? [] : [1 + up * multiple * distance]),
  ];
  const target = up > 0 ? Math.max(...targets) : Math.min(...targets);
  if (!(target > 0)) return "reward_risk_out_of_reach";
  return {
    price,
    ...hint,
    stopLossPrice,
    stopPct: floor.pct,
    takeProfitPrice: stopLimit(price * target, side === "long" ? "up" : "down"),
  };
}
