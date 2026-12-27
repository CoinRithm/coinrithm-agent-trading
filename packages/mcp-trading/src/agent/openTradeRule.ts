// risk.holdToStopOrTarget (opt-in, 2026-12-27): an open futures trade is left to
// its stop or its target, for 30 days at most (thesis.ts). One place, so the
// wake-up gate, the checks and the prompt agree on which trades that covers.
//
// A trade that lacks a stop or a target stays manageable: with nothing that ends
// it, a hands-off rule would keep it open for good.

import type { OpenPosition, RiskConfig } from "./types.js";

export type OpenTradeRisk = Pick<RiskConfig, "holdToStopOrTarget">;

const set = (v: unknown): boolean =>
  typeof v === "number" && Number.isFinite(v) && v > 0;

/** True for a trade the agent's own rules leave alone. */
export const runsAlone = (
  risk: OpenTradeRisk | undefined,
  position: {
    venue: OpenPosition["venue"];
    stopLossPrice?: number | null;
    takeProfitPrice?: number | null;
  },
): boolean =>
  risk?.holdToStopOrTarget === true &&
  position.venue === "futures" &&
  set(position.stopLossPrice) &&
  set(position.takeProfitPrice);
