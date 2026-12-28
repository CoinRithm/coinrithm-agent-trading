import { describe, it, expect } from "vitest";
import {
  estimateCostUsd,
  evaluateGate,
  noteLlmCall,
  pmCanWait,
} from "./gate.js";
import {
  Observation,
  RunState,
  SetupSignal,
  OpenPosition,
  PmMarket,
  TriggerPolicy,
  DEFAULT_TRIGGER_POLICY,
} from "./types.js";

function obs(
  setups: SetupSignal[],
  openPositions: OpenPosition[] = [],
  pmMarkets: PmMarket[] = [],
): Observation {
  return {
    asOf: "t",
    scopes: [],
    cashAvailableMusd: 50000,
    equityMusd: 50000,
    openPositions,
    openOrders: [],
    pmPositions: [],
    pmResolutions: [],
    pmMarkets,
    watch: [],
    setups,
    syncCursor: null,
    newClosedTrades: [],
    polledBeforeWrite: true,
  };
}
function state(partial: Partial<RunState> = {}): RunState {
  return {
    runId: "r",
    cyclesRun: 1,
    writesToday: 0,
    riskIncreasesToday: 0,
    realizedPnlMusd: 0,
    peakRealizedMusd: 0,
    consecutiveRejectCycles: 0,
    consecutiveModelFailures: 0,
    rateLimitHits: 0,
    disabled: false,
    dayKey: "d",
    cursor: null,
    seen: [],
    realizedPnlTodayMusd: 0,
    consecutiveExecFailures: 0,
    intentSeq: {},
    ...partial,
  };
}
const setup = (
  kind: SetupSignal["kind"],
  held?: "long" | "short",
): SetupSignal => ({
  symbol: "BTC",
  kind,
  bias: "short",
  strength: 0.8,
  note: "x",
  held,
});
const pol = (p: Partial<TriggerPolicy> = {}): TriggerPolicy => ({
  ...DEFAULT_TRIGGER_POLICY,
  ...p,
});
const POS: OpenPosition = { venue: "futures", id: 1, side: "short" };

describe("a trade that runs on its own (risk.holdToStopOrTarget)", () => {
  const hold = { holdToStopOrTarget: true };
  const bracket = { ...POS, stopLossPrice: 110, takeProfitPrice: 70 };
  const fires = (p: OpenPosition, risk?: typeof hold) =>
    evaluateGate(obs([], [p]), state(), pol(), 1000, risk);

  it("does not wake the model while a stop and a target are set", () => {
    expect(fires(bracket).codes).toContain("POSITION_OPEN");
    expect(fires(bracket, hold)).toEqual({
      fire: false,
      codes: [],
      reason: "no new setup; open trades run to their stop or target",
    });
  });

  it("still asks about a trade that nothing would end", () => {
    expect(fires({ ...bracket, takeProfitPrice: undefined }, hold).fire).toBe(
      true,
    );
    expect(fires({ ...bracket, stopLossPrice: undefined }, hold).fire).toBe(
      true,
    );
  });

  it("does not stand in the way of a new setup", () => {
    const g = evaluateGate(
      obs([setup("breakdown")], [bracket]),
      state(),
      pol(),
      1000,
      hold,
    );
    expect(g).toMatchObject({ fire: true, codes: ["PRICE_BREAKDOWN"] });
  });
});

describe("evaluateGate", () => {
  it("does NOT fire on a flat tape with no open position (and no PM)", () => {
    const g = evaluateGate(obs([]), state(), pol(), 1000);
    expect(g.fire).toBe(false);
    expect(g.codes).toEqual([]);
  });

  it("wakes for PM periodically on a quiet price tape once the cooldown elapsed", () => {
    const now = 100_000_000;
    const pm: PmMarket[] = [
      {
        source: "polymarket",
        slug: "x",
        outcomeExternalMarketId: "1",
        probability: 0.4,
      },
    ];
    const st = state({ lastLlmCallAt: now - 11 * 60_000 }); // 11 min > 10 min cooldown
    const g = evaluateGate(obs([], [], pm), st, pol(), now);
    expect(g.fire).toBe(true);
    expect(g.codes).toContain("PM_PERIODIC");
  });

  it("does not count a question that left prediction markets out", () => {
    const now = 100_000_000;
    const pm: PmMarket[] = [
      {
        source: "polymarket",
        slug: "x",
        outcomeExternalMarketId: "1",
        probability: 0.4,
      },
    ];
    const minutes = (n: number) => now - n * 60_000;
    const st = state({ lastLlmCallAt: minutes(2), pmLookedAt: minutes(11) });
    expect(evaluateGate(obs([], [], pm), st, pol(), now).codes).toEqual([
      "PM_PERIODIC",
    ]);
    st.pmLookedAt = minutes(9);
    expect(evaluateGate(obs([], [], pm), st, pol(), now).fire).toBe(false);
  });

  it.each([
    ["seen a moment ago", 2, 10, true],
    ["a little late", 19, 10, true],
    ["long overdue", 20, 10, false],
    ["never on its own", 2, 0, false],
    ["not asked anything yet", undefined, 10, true],
  ])(
    "prediction markets can wait while complete setups are judged: %s",
    (_, age, every, wait) => {
      const now = 100_000_000;
      const st = state(
        age === undefined ? {} : { lastLlmCallAt: now - age * 60_000 },
      );
      expect(pmCanWait(st, pol({ pmEvalCooldownMinutes: every }), now)).toBe(
        wait,
      );
    },
  );

  it("does NOT wake for PM within the cooldown window", () => {
    const now = 100_000_000;
    const pm: PmMarket[] = [
      {
        source: "polymarket",
        slug: "x",
        outcomeExternalMarketId: "1",
        probability: 0.4,
      },
    ];
    const st = state({ lastLlmCallAt: now - 2 * 60_000 }); // 2 min < 10 min cooldown
    const g = evaluateGate(obs([], [], pm), st, pol(), now);
    expect(g.fire).toBe(false);
  });

  it.each([
    { ageMinutes: 11, budget: 1, fire: false },
    { ageMinutes: 60, budget: 1, fire: true },
    { ageMinutes: 11, budget: 2, fire: true },
    { ageMinutes: 11, budget: 0, fire: true },
  ])(
    "PM periodic evaluation respects budget $budget after $ageMinutes minutes (fire=$fire)",
    ({ ageMinutes, budget, fire }) => {
      const now = 100_000_000;
      const lastCall = now - ageMinutes * 60_000;
      const g = evaluateGate(
        obs(
          [],
          [],
          [
            {
              source: "polymarket",
              slug: "x",
              outcomeExternalMarketId: "1",
              probability: 0.4,
            },
          ],
        ),
        state({
          lastLlmCallAt: lastCall,
          llmCallTimestamps: [lastCall],
          lastTriggerFingerprint: "PM_PERIODIC",
        }),
        pol({
          maxLlmCallsPerHour: budget,
          pmEvalCooldownMinutes: 10,
          // PM uses its own cooldown, not the crypto-entry debounce.
          debounceMinutes: 30,
        }),
        now,
      );
      expect(g).toEqual({
        fire,
        codes: ["PM_PERIODIC"],
        reason: fire
          ? "PM periodic eval (quiet price tape)"
          : "hourly LLM budget 1 reached",
      });
    },
  );

  it("names a coin that meets the agent's own entry rule", () => {
    const r = evaluateGate(obs([setup("entry_rule")]), state(), pol(), 1000);
    expect(r).toMatchObject({ fire: true, codes: ["ENTRY_RULE"] });
  });
  it("fires on a fresh (not-held) entry setup", () => {
    const g = evaluateGate(obs([setup("breakdown")]), state(), pol(), 1000);
    expect(g.fire).toBe(true);
    expect(g.codes).toContain("PRICE_BREAKDOWN");
  });

  it("always fires when an open position exists (manage path)", () => {
    const g = evaluateGate(obs([], [POS]), state(), pol(), 1000);
    expect(g.fire).toBe(true);
    expect(g.codes).toContain("POSITION_OPEN");
  });

  it("flags a big PnL swing on an open position", () => {
    const g = evaluateGate(
      obs([], [{ ...POS, unrealizedPnlMusd: -300 }]),
      state(),
      pol(),
      1000,
    );
    expect(g.codes).toContain("POSITION_BIG_PNL_SWING");
  });

  it("a held setup with no open position adds no entry trigger", () => {
    const g = evaluateGate(
      obs([setup("downtrend", "short")]),
      state(),
      pol(),
      1000,
    );
    expect(g.fire).toBe(false);
  });

  it("always-mode fires even with no trigger", () => {
    const g = evaluateGate(obs([]), state(), pol({ mode: "always" }), 1000);
    expect(g.fire).toBe(true);
  });

  it("suppresses entry-only cycles over the hourly budget", () => {
    const now = 10_000_000;
    const st = state({
      llmCallTimestamps: [now - 1000, now - 2000, now - 3000],
    });
    const g = evaluateGate(
      obs([setup("breakout")]),
      st,
      pol({ maxLlmCallsPerHour: 3 }),
      now,
    );
    expect(g.fire).toBe(false);
    expect(g.reason).toMatch(/budget/);
  });

  it("exempts an open position from the hourly budget", () => {
    const now = 10_000_000;
    const st = state({
      llmCallTimestamps: [now - 1000, now - 2000, now - 3000],
    });
    const g = evaluateGate(
      obs([], [POS]),
      st,
      pol({ maxLlmCallsPerHour: 3 }),
      now,
    );
    expect(g.fire).toBe(true);
  });

  it("debounces an identical entry-trigger set within the window", () => {
    const now = 10_000_000;
    const st = state({
      lastTriggerFingerprint: "PRICE_BREAKOUT",
      lastLlmCallAt: now - 60_000,
    });
    const g = evaluateGate(
      obs([setup("breakout")]),
      st,
      pol({ debounceMinutes: 5 }),
      now,
    );
    expect(g.fire).toBe(false);
    expect(g.reason).toMatch(/debounced/);
  });
});

describe("noteLlmCall", () => {
  it("records the call time + sorted fingerprint", () => {
    const st = state();
    noteLlmCall(st, ["PRICE_BREAKOUT", "POSITION_OPEN"], 5000);
    expect(st.lastLlmCallAt).toBe(5000);
    expect(st.lastTriggerFingerprint).toBe("POSITION_OPEN,PRICE_BREAKOUT");
    expect(st.llmCallTimestamps).toEqual([5000]);
  });
});

describe("estimateCostUsd", () => {
  it("is zero for the free NVIDIA tier", () => {
    expect(estimateCostUsd("nvidia", 5000, 300)).toBe(0);
  });
  it("is positive for a paid provider", () => {
    expect(estimateCostUsd("anthropic", 1_000_000, 0)).toBeGreaterThan(0);
  });
});
