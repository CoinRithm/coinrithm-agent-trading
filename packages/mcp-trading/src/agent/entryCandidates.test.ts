import { describe, expect, it } from "vitest";
import {
  askAgain,
  entryCandidates,
  entryView,
  overlooksAll,
} from "./entryCandidates.js";
import { entryCandidateLines } from "./prompt.js";
import { repairFuturesTakeProfit } from "./runner.js";
import { parseSkill } from "./skill.js";
import { renderFolderOfOne } from "./templates.js";
import type { AgentSpec, Observation, SetupSignal } from "./types.js";

const agent = (risk: Partial<AgentSpec["risk"]> = {}): AgentSpec => {
  const { spec } = parseSkill(renderFolderOfOne("a", "conservative"));
  return {
    ...spec,
    venues: ["futures"],
    risk: {
      ...spec.risk,
      maxLeverage: 4,
      perTradeMarginMusd: 5000,
      maxConcurrentPositions: 2,
      minStopDistanceAtr: 6,
      ...risk,
    },
    limits: { ...spec.limits, maxOpenMarginMusd: 20000 },
    capitalSizing: {
      version: "equity_fraction_v1",
      futuresRiskPct: 0.75,
      pmMaxLossPct: 1,
      perTicketCapitalPct: 10,
      totalCapitalPct: 50,
      cashReservePct: 20,
      minRewardRisk: 3,
    },
  };
};
const flag = (over: Partial<SetupSignal> = {}): SetupSignal => ({
  symbol: "ETH",
  kind: "entry_rule",
  bias: "long",
  strength: 0.9,
  note: "every entry condition holds: rsi14 45.0",
  ...over,
});
const seen = (
  setups: SetupSignal[],
  committed = 0,
  openPositions: unknown[] = [],
  priceUsd = 200,
): Observation =>
  ({
    asOf: new Date().toISOString(),
    cashAvailableMusd: 20000 - committed,
    capitalBook: {
      status: "ready",
      walletId: 1,
      conservativeEquityMusd: 20000,
      cashAvailableMusd: 20000 - committed,
      committedCapitalMusd: committed,
    },
    openPositions,
    watch: [
      {
        symbol: "ETH",
        coinId: "1027",
        priceUsd,
        indicators: { atr14: priceUsd / 100 },
      },
    ],
    setups,
  }) as unknown as Observation;

describe("coins the runner would refuse", () => {
  const watched = (over: Record<string, unknown>) => {
    const observation = seen([flag()]);
    Object.assign(observation.watch[0], over);
    return observation;
  };
  const market = (over: Partial<AgentSpec> = {}): AgentSpec => ({
    ...agent(),
    universe: { rank: { min: 1, max: 100 }, minVolume24hUsd: 50_000_000 },
    ...over,
  });

  it.each([
    ["outside", { withinBoundaries: false }, ["outside_universe"]],
    ["not checked this cycle", {}, ["outside_universe"]],
    ["inside", { withinBoundaries: true }, []],
    ["found by the scan", { discovered: true }, []],
  ])("a watched coin %s the declared market", (_, over, reasons) => {
    const { candidates, noRoom } = entryCandidates(market(), watched(over));
    expect(noRoom.map((n) => n.reason)).toEqual(reasons);
    expect(candidates).toHaveLength(1 - reasons.length);
  });

  it("needs no market check without a declared market", () => {
    expect(
      entryCandidates(agent(), watched({ withinBoundaries: false })).candidates,
    ).toHaveLength(1);
  });

  it("names a missing futures reference", () => {
    const futuresEntryEligibility = {
      status: "reference_unavailable",
      referenceRequired: true,
      venue: null,
      symbol: null,
      referenceFetchedAt: null,
      maxReferenceAgeHours: 48,
      evaluatedAt: "2026-12-28T00:00:00.000Z",
    };
    expect(
      entryCandidates(agent(), watched({ futuresEntryEligibility })).noRoom,
    ).toEqual([
      { symbol: "ETH", side: "long", reason: "futures_reference_unavailable" },
    ]);
  });
});

describe("a skip that passes over every complete setup", () => {
  const near = [
    { symbol: "NEAR", side: "short", price: 2, note: "" },
    { symbol: "ADA", side: "short", price: 0.1, note: "" },
  ] as const;
  const skip = (reason?: string, rationale?: string) =>
    ({ decision: "skip", reason, rationale, actions: [] }) as const;

  it.each([
    ["no entry candidates", "Observation.setups is empty.", true],
    ["nothing to do", "All bets are near resolution.", true],
    [undefined, undefined, true],
    ["headline against NEAR", undefined, false],
    ["news", "I leave ADA out: its network halted an hour ago.", false],
  ])("%s | %s", (reason, rationale, overlooked) => {
    expect(
      overlooksAll(near, { ...skip(reason, rationale), actions: [] }),
    ).toBe(overlooked);
  });

  it("is no matter without a setup, or when the answer acts", () => {
    expect(overlooksAll([], { ...skip("quiet"), actions: [] })).toBe(false);
    expect(
      overlooksAll(near, {
        decision: "act",
        actions: [{ type: "futures_close", positionId: 1 }],
      }),
    ).toBe(false);
  });

  it("shows the model those coins and what it still manages", () => {
    const spec = agent({
      holdToStopOrTarget: true,
      entryPredicates: [
        {
          side: "long",
          symbol: "BTC",
          metric: "change7d",
          operator: "gte",
          threshold: 0,
          maxAgeSeconds: 1800,
        },
      ],
    });
    const observation = seen([flag()]);
    const { candidates } = entryCandidates(spec, observation);
    const row = observation.watch[0];
    const trade = (id: number, symbol: string, levels = {}) => ({
      venue: "futures" as const,
      id,
      symbol,
      side: "long",
      ...levels,
    });
    observation.watch = ["ETH", "SOL", "ADA", "XRP", "BTC"].map((symbol) => ({
      ...row,
      symbol,
    }));
    observation.openPositions = [
      trade(1, "SOL", { stopLossPrice: 1, takeProfitPrice: 9 }),
      trade(2, "ADA"),
    ];
    observation.openOrders = [];
    observation.spotHoldings = [{ symbol: "XRP", coinId: "52", quantity: 1 }];
    const view = entryView(spec, observation, candidates);
    // SOL runs to its stop or target by itself.
    expect(view.watch.map((w) => w.symbol)).toEqual(["ETH", "ADA", "XRP"]);
    expect(view.pmMarkets).toEqual([]);
    // Bitcoin is not up for a trade, but the rule reads it.
    expect(view.references).toEqual([
      { symbol: "BTC", coinId: "1027", indicators: row.indicators },
    ]);
    // The second question starts from the view of the first.
    expect(
      entryView(spec, { ...observation, ...view }, candidates).references,
    ).toEqual(view.references);
  });

  it("asks again with the coins by name", () => {
    expect(askAgain(near)).toContain("NEAR short, ADA short");
  });
});

describe("entries that are ready to open", () => {
  it.each([
    ["long", 188, 236.81],
    ["short", 212, 163.2],
  ] as const)(
    "prints a stop and a target the runner accepts unchanged for a %s",
    (side, stopLossPrice, takeProfitPrice) => {
      const { candidates, noRoom } = entryCandidates(
        agent(),
        seen([flag({ bias: side })]),
      );
      expect(noRoom).toEqual([]);
      // 6 x 2 away from 200 is 6%. Three times that plus the fees is 18.4%.
      expect(candidates).toEqual([
        {
          symbol: "ETH",
          side,
          price: 200,
          stopLossPrice,
          stopPct: 6,
          takeProfitPrice,
          note: "rsi14 45.0",
        },
      ]);
    },
  );

  // A rounded stop lies a little further away than the rule asks, so the target
  // has to be worked out from the printed stop. Otherwise the runner moves it.
  it("prints a target that fits the printed stop at every price size", () => {
    for (const price of [0.000012345, 0.015513, 1.2345, 87.31, 98765.43])
      for (const side of ["long", "short"] as const)
        for (const minStopDistanceAtr of [0.5, 6, 11]) {
          const { candidates } = entryCandidates(
            agent({ minStopDistanceAtr }),
            seen([flag({ bias: side })], 0, [], price),
          );
          const open = {
            type: "futures_open" as const,
            symbol: "ETH",
            side,
            leverage: 4,
            marginMusd: 500,
            stopLossPrice: candidates[0].stopLossPrice,
            takeProfitPrice: candidates[0].takeProfitPrice,
          };
          const quote = {
            eligible: true,
            entryPrice: price,
            futuresFeeBps: 5,
            estimatedEntryFeeMusd: 1,
          };
          const { repaired } = repairFuturesTakeProfit(open, quote as never, 3);
          expect([price, side, minStopDistanceAtr, repaired]).toEqual([
            price,
            side,
            minStopDistanceAtr,
            false,
          ]);
        }
  });

  it("prints the target the runner sets, and the farther one with a floor", () => {
    const at = (targetR: number, minRewardRisk: number | undefined) => {
      const spec = agent({ targetR });
      if (minRewardRisk) spec.capitalSizing!.minRewardRisk = minRewardRisk;
      else delete spec.capitalSizing;
      return (["long", "short"] as const).map(
        (bias) =>
          entryCandidates(spec, seen([flag({ bias })])).candidates[0]
            .takeProfitPrice,
      );
    };
    // 6 x atr14 = 6% away from 200: stops at 188 and 212.
    expect(at(3, undefined)).toEqual([236, 164]);
    expect(at(3, 2)).toEqual([236, 164]);
    const [long, short] = at(3, 4);
    expect(long).toBeGreaterThan(248);
    expect(short).toBeLessThan(152);
    const { candidates } = entryCandidates(
      agent({ targetR: 5 }),
      seen([flag()]),
    );
    expect(entryCandidateLines(candidates, true, 5)[1]).toContain(
      "stopLossPrice 188 or lower (6% away), target 260 set by the runner.",
    );
  });

  it("leaves out what the agent has not set", () => {
    const bare = agent({ minStopDistanceAtr: undefined });
    expect(entryCandidates(bare, seen([flag()])).candidates).toEqual([
      { symbol: "ETH", side: "long", price: 200, note: "rsi14 45.0" },
    ]);
  });

  it.each(["long", "short"] as const)(
    "shows a %s that fits at 1x but falls below minimum margin at 4x",
    (bias) => {
      const small = seen([flag({ bias })]);
      Object.assign(small.capitalBook!, {
        conservativeEquityMusd: 250,
        cashAvailableMusd: 250,
      });
      small.cashAvailableMusd = 250;
      const { candidates, noRoom } = entryCandidates(agent(), small);
      expect(noRoom).toEqual([]);
      expect(candidates[0]).toMatchObject({ side: bias, suggestedLeverage: 1 });
      expect(entryCandidateLines(candidates, true).join(" ")).toContain(
        "Use 1x",
      );
      // A genuinely undersized trade still fails at 1x.
      Object.assign(small.capitalBook!, {
        conservativeEquityMusd: 50,
        cashAvailableMusd: 50,
      });
      small.cashAvailableMusd = 50;
      expect(entryCandidates(agent(), small).noRoom[0]?.reason).toBe(
        "capital_ticket_below_minimum",
      );
    },
  );

  it("says why there is no room instead of offering the trade", () => {
    const held = [
      { venue: "futures", symbol: "BTC", marginMusd: 100 },
      { venue: "futures", symbol: "SOL", marginMusd: 100 },
    ];
    const reason = (observation: Observation, spec = agent()) => {
      const { candidates, noRoom } = entryCandidates(spec, observation);
      expect(candidates).toEqual([]);
      return noRoom[0].reason;
    };
    expect(reason(seen([flag()], 200, held))).toBe("max_positions");
    expect(reason(seen([flag()], 9995))).toBe("capital_ticket_below_minimum");
    expect(reason(seen([flag()], 10000))).toBe(
      "capital_allocation_or_reserve_exhausted",
    );
    const wide = agent({
      minStopDistanceAtr: undefined,
      minStopDistancePct: 34,
    });
    expect(reason(seen([flag({ bias: "short" })]), wide)).toBe(
      "reward_risk_out_of_reach",
    );
  });

  it("ignores the scan's own flags, held coins and agents without futures", () => {
    const flags = [flag({ kind: "uptrend" }), flag({ held: "long" })];
    const none = { candidates: [], noRoom: [] };
    expect(entryCandidates(agent(), seen(flags))).toEqual(none);
    expect(
      entryCandidates({ ...agent(), venues: ["spot"] }, seen([flag()])),
    ).toEqual(none);
  });
});
