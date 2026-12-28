import { describe, expect, it } from "vitest";
import { moveStopOut } from "./stopFloor.js";
import type { ProposedAction } from "./types.js";

type Open = Extract<ProposedAction, { type: "futures_open" }>;
const open = (over: Partial<Open> = {}): Open => ({
  type: "futures_open",
  symbol: "BTC",
  side: "long",
  leverage: 3,
  marginMusd: 1_000,
  stopLossPrice: 99.5,
  takeProfitPrice: 101,
  ...over,
});
const at100 = { priceUsd: 100, indicators: { atr14: 1 } };
const move = (
  over: Partial<Open> = {},
  risk: Parameters<typeof moveStopOut>[1] = { minStopDistancePct: 2 },
  resizes = false,
  entry: Parameters<typeof moveStopOut>[2] = at100,
) => moveStopOut(open(over), risk, entry, resizes);

describe("moveStopOut", () => {
  it.each([
    ["long", 99.5, 101, 97.9, 104.2],
    ["short", 100.5, 99, 102.1, 95.8],
  ] as const)(
    "keeps the reward for the risk of a %s and what its stop costs",
    (side, stopLossPrice, takeProfitPrice, stop, target) => {
      const asked = { side, stopLossPrice, takeProfitPrice };
      const { action, repair } = move(asked)!;
      expect(action.stopLossPrice).toBe(stop);
      expect(action.takeProfitPrice).toBeCloseTo(target, 6);
      // 0.5% of 1,000 is 2.1% of 238.09.
      expect(action.marginMusd).toBe(238.09);
      expect(repair).toEqual({
        requestedStopLossPrice: stopLossPrice,
        appliedStopLossPrice: stop,
        requestedTakeProfitPrice: takeProfitPrice,
        requestedMarginMusd: 1_000,
        minDistance: "risk.minStopDistancePct 2",
      });
      // A sizing policy sets the margin from the stop itself.
      expect(
        move(asked, { minStopDistancePct: 2 }, true)!.action.marginMusd,
      ).toBe(1_000);
    },
  );

  it("measures in the coin's own candle ranges when that is wider", () => {
    const risk = { minStopDistancePct: 2, minStopDistanceAtr: 6 };
    expect(move({}, risk)!.action.stopLossPrice).toBe(93.7);
  });

  it("leaves the target to the runner when a short's would lie below zero or the agent has its own multiple", () => {
    const far = { side: "short", stopLossPrice: 100.05 } as const;
    expect(
      move({ ...far, takeProfitPrice: 95 })!.action.takeProfitPrice,
    ).toBeUndefined();
    expect(
      move({}, { minStopDistancePct: 2, targetR: 3 })!.action.takeProfitPrice,
    ).toBe(101);
  });

  it("flags a ticket that cannot keep its risk instead of rounding it up", () => {
    expect(move({ marginMusd: 20 })).toMatchObject({
      action: { marginMusd: 4.76 },
      belowMinimum: true,
    });
    expect(move({ marginMusd: 5 })!.belowMinimum).toBe(true);
    expect(move({ marginMusd: 42 })!.belowMinimum).toBe(false);
    expect(
      move({ marginMusd: 20 }, { minStopDistancePct: 2 }, true)!.belowMinimum,
    ).toBe(false);
  });

  it("touches nothing else", () => {
    for (const moved of [
      move({ stopLossPrice: 97 }),
      move({ stopLossPrice: 101 }),
      move({ stopLossPrice: undefined }),
      move({}, {}),
      moveStopOut(open(), { minStopDistancePct: 2 }, undefined, false),
      move({}, { minStopDistanceAtr: 6 }, false, { priceUsd: 100 }),
      move({}, { minStopDistancePct: 99 }),
    ])
      expect(moved).toBeUndefined();
  });
});
