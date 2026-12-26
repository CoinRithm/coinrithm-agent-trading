// The spot coins an agent owns, for its prompt. No agent endpoint lists them:
// the portfolio gives only their total value and the wallet answers for one
// coin at a time. So that total decides whether to ask at all, and the reads
// stop as soon as the coins found account for it. The runner calls this only
// when it is about to ask a model.
import type { CoinRithmClient } from "./client.js";
import { asNum, asObj } from "./extract.js";
import type { AgentTrace, Observation, SpotHolding } from "./types.js";

// Each read is one of the 120 requests a key has per minute.
const MAX_WALLET_READS = 20;
// Total and prices are read moments apart, so they never match exactly.
const PRICE_DRIFT = 0.02;

const cents = (n: number) => Math.round(n * 100) / 100;

export async function readSpotHoldings(
  client: Pick<CoinRithmClient, "wallet">,
  portfolio: unknown,
  { watch, openOrders }: Pick<Observation, "watch" | "openOrders">,
  trace?: AgentTrace,
): Promise<Pick<Observation, "spotHoldings" | "spotUnlistedMusd">> {
  const equity = asObj(asObj(portfolio).equity);
  const totalUsd = asNum(equity.totalUsd);
  const cashTotal = asNum(equity.cashTotal);
  if (totalUsd === undefined || cashTotal === undefined) return {};
  const coinsUsd = totalUsd - cashTotal;
  const slack = Math.max(1, coinsUsd * PRICE_DRIFT);
  // The API counts a coin without a live price as zero, and says so here.
  const unpriced = equity.spotValuationComplete === false;

  // One read per coin, those with a resting sell order first.
  const selling = new Set(
    openOrders.filter((o) => o.side === "sell").map((o) => o.coinId),
  );
  const coins = [
    ...new Map(
      watch.flatMap((w) => (w.coinId ? [[w.coinId, w] as const] : [])),
    ),
  ].sort(([a], [b]) => Number(selling.has(b)) - Number(selling.has(a)));

  const spotHoldings: SpotHolding[] = [];
  let unlisted = coinsUsd;
  for (const [coinId, { symbol, priceUsd }] of coins.slice(
    0,
    MAX_WALLET_READS,
  )) {
    if (unlisted <= slack && !unpriced) break;
    const read = await client.wallet({ coinId }, trace);
    const asset = asObj(asObj(read.data).coin);
    const quantity = asNum(asset.available);
    if (!read.ok || quantity === undefined) continue;
    const inOrders = asNum(asset.frozen) ?? 0;
    const value =
      priceUsd === undefined ? undefined : (quantity + inOrders) * priceUsd;
    // Nothing, or the dust a full sell leaves behind.
    if (quantity + inOrders <= 0 || (value ?? 1) < 0.01) continue;
    unlisted -= value ?? 0;
    const avgCostUsd = asNum(asset.avgCostUsd);
    spotHoldings.push({
      symbol,
      coinId,
      quantity,
      ...(inOrders > 0 ? { inOrders } : {}),
      ...(avgCostUsd ? { avgCostUsd: Number(avgCostUsd.toPrecision(8)) } : {}),
      ...(value !== undefined ? { valueUsd: cents(value) } : {}),
    });
  }
  // Something is owned that has no price and was not found: not known, not none.
  if (unpriced && spotHoldings.length === 0 && unlisted <= slack) return {};
  // A listed coin without a price would be counted here as well: say nothing.
  const allValued = spotHoldings.every((h) => h.valueUsd !== undefined);
  return {
    spotHoldings,
    ...(allValued && unlisted > slack
      ? { spotUnlistedMusd: cents(unlisted) }
      : {}),
  };
}
