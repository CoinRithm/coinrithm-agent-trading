import { describe, expect, it } from "vitest";
import { readSpotHoldings } from "./spotHoldings.js";
import type { SpotOrder } from "./types.js";

// The wallet answers for one coin: what is free, what orders reserve, and the
// average cost. The portfolio splits the book into cash and everything else.
const PRICES: Record<string, number | undefined> = {
  BTC: 100_000,
  ETH: 3_000,
  LTC: 100,
};

async function read({
  coinsUsd,
  owned = {},
  equity = {},
  openOrders = [],
  watch = Object.keys(PRICES),
}: {
  coinsUsd: number;
  owned?: Record<string, object | "fails">;
  equity?: object;
  openOrders?: SpotOrder[];
  watch?: string[];
}) {
  const asked: Array<string | undefined> = [];
  const client = {
    wallet: async (query?: { coinId?: string }) => {
      asked.push(query?.coinId);
      const coin = owned[query?.coinId ?? ""] ?? null;
      return coin === "fails"
        ? { ok: false, status: 503, data: {} }
        : { ok: true, status: 200, data: { coin } };
    },
  };
  const portfolio = {
    equity: {
      totalUsd: 30_000 + coinsUsd,
      cashTotal: 30_000,
      spotValuationComplete: true,
      ...equity,
    },
  };
  const book = await readSpotHoldings(client as never, portfolio, {
    watch: watch.map((symbol) => ({
      symbol,
      coinId: symbol,
      priceUsd: PRICES[symbol],
    })),
    openOrders,
  });
  return { ...book, asked };
}

describe("the spot coins an agent owns", () => {
  it("asks nothing for a book without coins", async () => {
    expect(await read({ coinsUsd: 0.4 })).toEqual({
      spotHoldings: [],
      asked: [],
    });
  });

  it("claims nothing when the portfolio does not say how much is cash", async () => {
    expect(
      await read({ coinsUsd: 900, equity: { cashTotal: undefined } }),
    ).toEqual({ asked: [] });
  });

  it("reads a coin that is up for sale first and stops when the total is explained", async () => {
    expect(
      await read({
        coinsUsd: 9_050,
        owned: {
          ETH: { available: 2, frozen: 1, avgCostUsd: 2_500.123456789 },
        },
        openOrders: [
          { id: 1, coinId: "LTC", side: "buy" },
          { id: 2, coinId: "ETH", side: "sell" },
        ],
      }),
    ).toEqual({
      spotHoldings: [
        {
          symbol: "ETH",
          coinId: "ETH",
          quantity: 2,
          inOrders: 1,
          avgCostUsd: 2_500.1235,
          valueUsd: 9_000,
        },
      ],
      asked: ["ETH"],
    });
  });

  it("puts a number on what it could not name", async () => {
    expect(
      await read({
        coinsUsd: 16_000,
        owned: { BTC: "fails", LTC: { available: 10, frozen: 0 } },
      }),
    ).toEqual({
      spotHoldings: [
        { symbol: "LTC", coinId: "LTC", quantity: 10, valueUsd: 1_000 },
      ],
      spotUnlistedMusd: 15_000,
      asked: ["BTC", "ETH", "LTC"],
    });
  });

  it("leaves out the dust of a full sell", async () => {
    const { spotHoldings } = await read({
      coinsUsd: 1_000,
      owned: { BTC: { available: 0.00000001 }, LTC: { available: 10 } },
    });
    expect(spotHoldings).toMatchObject([{ symbol: "LTC" }]);
  });

  // The API values such a coin at zero, so the total cannot prove anything.
  it("looks for a coin without a price, and never reads its absence as none", async () => {
    const unpriced = {
      coinsUsd: 0,
      equity: { spotValuationComplete: false },
      watch: ["BTC", "NEW"],
    };
    expect(
      await read({ ...unpriced, owned: { NEW: { available: 5 } } }),
    ).toEqual({
      spotHoldings: [{ symbol: "NEW", coinId: "NEW", quantity: 5 }],
      asked: ["BTC", "NEW"],
    });
    expect(await read(unpriced)).toEqual({ asked: ["BTC", "NEW"] });
  });

  it("asks at most 20 times", async () => {
    const watch = Array.from({ length: 50 }, (_, i) => `COIN${i}`);
    const { asked, spotUnlistedMusd } = await read({ coinsUsd: 500, watch });
    expect(asked).toHaveLength(20);
    expect(spotUnlistedMusd).toBe(500);
  });
});
