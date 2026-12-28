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
  entry: Parameters<typeof moveStopOut>[2] = at100,
) => moveStopOut(open(over), risk, entry);

describe("moveStopOut", () => {
  it.each([
    ["long", 99.5, 101, 97.9, 104.2],
    ["short", 100.5, 99, 102.1, 95.8],
  ] as const)(
    "keeps the reward for the risk of a %s, and its size",
    (side, stopLossPrice, takeProfitPrice, stop, target) => {
      const { action, repair } = move({
        side,
        stopLossPrice,
        takeProfitPrice,
      })!;
      expect(action.stopLossPrice).toBe(stop);
      expect(action.takeProfitPrice).toBeCloseTo(target, 6);
      expect(action.marginMusd).toBe(1_000);
      expect(action.leverage).toBe(3);
      expect(repair).toEqual({
        requestedStopLossPrice: stopLossPrice,
        appliedStopLossPrice: stop,
        requestedTakeProfitPrice: takeProfitPrice,
        minDistance: "risk.minStopDistancePct 2",
      });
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

  it("touches nothing else", () => {
    for (const moved of [
      move({ stopLossPrice: 97 }),
      move({ stopLossPrice: 101 }),
      move({ stopLossPrice: undefined }),
      move({}, {}),
      moveStopOut(open(), { minStopDistancePct: 2 }, undefined),
      move({}, { minStopDistanceAtr: 6 }, { priceUsd: 100 }),
      move({}, { minStopDistancePct: 99 }),
    ])
      expect(moved).toBeUndefined();
  });
});
