// The closest stop an agent may set on a new futures entry, in percent of the
// price: risk.minStopDistancePct, or risk.minStopDistanceAtr times the coin's
// own atr14, whichever is wider. One place, so the printed limit, the check at
// entry and the exit level of the thesis always agree.

import type { AgentSpec, WatchEntry } from "./types.js";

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
