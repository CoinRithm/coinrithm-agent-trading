// Owns closed-trade accounting, sync progress and bounded trade memory.
// Call once per deduplicated observation, before capturing observed evidence
// and evaluating drawdown. It does not decide whether observation reads succeeded.
import type { RunState, Observation } from "./types.js";
import type { ObserveOutput } from "./observe.js";
import { bookTradesV1 } from "./riskReadsV1.js";
import { asObj, asNum, asStr } from "./extract.js";

export function reconcileObservation(
  state: RunState,
  { observation, tradeSync, keyId, riskReadsV1 }: ObserveOutput,
): void {
  if (riskReadsV1) {
    bookTradesV1(state, observation);
    const rows = observation.newClosedTrades.slice(-5);
    journalTrades(state, observation, rows, "WIN");
    return;
  }
  if (keyId !== undefined) state.syncKeyId = keyId;
  if (!tradeSync?.next) return;
  Object.assign(state, tradeSync.next);
  state.cursor = tradeSync.syncCursor;
  if (tradeSync.walletId !== undefined) state.syncWalletId = tradeSync.walletId;
  journalTrades(state, observation);
}

export function journalTrades(
  state: RunState,
  observation: Pick<Observation, "newClosedTrades" | "asOf">,
  rows = observation.newClosedTrades.slice(0, 5).reverse(),
  flat = "NEUTRAL",
): void {
  // Slice-3 reflection: journal closed-trade OUTCOMES (not just opens) so the agent
  // remembers how its theses RESOLVED — a stop-out it should not revenge-trade, a
  // winner its style works on. Defensive field reads (the /trades shape varies);
  // a partial entry is harmless, a missing one is skipped.
  for (const t of rows) {
    const o = asObj(t);
    const sym = asStr(o.symbol) ?? asStr(o.coinSymbol) ?? asStr(o.coinId);
    const pnl =
      asNum(o.realizedPnlMusd) ??
      asNum(o.pnlMusd) ??
      asNum(o.realizedPnl) ??
      asNum(o.pnl);
    const side = asStr(o.side);
    if (sym || pnl != null) {
      const did =
        `closed ${side ?? ""} ${sym ?? "position"}`.trim() +
        (pnl != null
          ? `: ${pnl >= 0 ? "+" : ""}${Math.round(pnl)}mUSD ${pnl === 0 ? flat : pnl > 0 ? "WIN" : "LOSS"}`
          : "");
      state.journal = [
        ...(state.journal ?? []),
        { at: observation.asOf, did },
      ].slice(-12);
    }
  }
}
