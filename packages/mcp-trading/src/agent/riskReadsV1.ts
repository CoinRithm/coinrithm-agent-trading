// The risk reads of runner versions up to 0.7.21, kept word for word: closed
// futures only, booked on the day they are first seen, no check for a partial
// position book. The hosted scheduler still uses them for agents whose owner
// has not accepted the wider accounting in riskReads.ts. Delete this file when
// no agent needs it.
import type { CoinRithmClient } from "./client.js";
import type { AgentTrace, Observation, RunState } from "./types.js";
import type { TradeSync } from "./riskReads.js";
import { asArr, asNum, asObj, asStr } from "./extract.js";

const keyOf = (trade: unknown): string => {
  const t = asObj(trade);
  return `${asStr(t.venue) ?? "futures"}:${asNum(t.id) ?? String(t.id)}`;
};

export async function pollTradesV1(
  client: CoinRithmClient,
  state: RunState,
  trace?: AgentTrace,
): Promise<TradeSync> {
  const read = await client.trades(
    {
      venue: "futures",
      updatedSince: state.cursor ?? undefined,
      limit: state.cursor ? 50 : 1,
    },
    trace,
  );
  if (!read.ok)
    return {
      polledBeforeWrite: false,
      syncCursor: state.cursor,
      newClosedTrades: [],
    };
  const page = asObj(read.data);
  return {
    polledBeforeWrite: true,
    syncCursor: asStr(page.asOf) ?? state.cursor,
    newClosedTrades: asArr(page.trades)
      .map(asObj)
      .filter((t) => !state.seen.includes(keyOf(t))),
  };
}

export function bookTradesV1(state: RunState, observation: Observation): void {
  for (const t of observation.newClosedTrades) {
    const pnl = asNum(asObj(t).realizedPnlMusd);
    if (pnl != null) {
      state.realizedPnlMusd += pnl;
      state.realizedPnlTodayMusd += pnl;
    }
    state.seen.push(keyOf(t));
  }
  if (state.realizedPnlMusd > state.peakRealizedMusd)
    state.peakRealizedMusd = state.realizedPnlMusd;
  state.cursor = observation.syncCursor;
  state.seen = state.seen.slice(-500);
}

// What the wider reads add to an observation, taken out again.
export function withoutRiskReads(observation: Observation): Observation {
  const plain = { ...observation };
  delete plain.positionReads;
  delete plain.riskReadIssue;
  return plain;
}
