// triggerPolicy.oncePerCandle through the pure helpers and the real cycle.

import { describe, expect, it, vi } from "vitest";
import { noteCandleLooks, restingCoins } from "./candleLooks.js";
import type { CoinRithmClient } from "./client.js";
import { validateAction } from "./decisionValidator.js";
import { futuresEntryChoices } from "./futuresEligibility.js";
import { evaluateGate } from "./gate.js";
import { runCycle, type RunnerDeps } from "./runner.js";
import { buildSystemPrompt } from "./prompt.js";
import { parseSkill } from "./skill.js";
import { newState } from "./state.js";
import { renderFolderOfOne } from "./templates.js";
import {
  DEFAULT_TRIGGER_POLICY,
  type Observation,
  type PlannedAction,
  type WatchEntry,
} from "./types.js";

const ON = { ...DEFAULT_TRIGGER_POLICY, oncePerCandle: true };
const coin = (symbol: string, asOf?: string): WatchEntry =>
  ({
    symbol,
    coinId: "1",
    priceUsd: 100,
    freshness: { status: "fresh" },
    ...(asOf ? { indicatorContext: { range: "1M", asOf } } : {}),
  }) as unknown as WatchEntry;
const seen = (
  watch: WatchEntry[],
  over: Partial<Observation> = {},
): Observation => ({
  asOf: "2026-12-27T15:05:00.000Z",
  scopes: ["trade:futures"],
  cashAvailableMusd: 1_000,
  equityMusd: 50_000,
  openPositions: [],
  openOrders: [],
  pmPositions: [],
  pmMarkets: [],
  setups: [],
  watch,
  syncCursor: null,
  newClosedTrades: [],
  polledBeforeWrite: true,
  ...over,
});
const open = (symbol: string, over: Partial<PlannedAction>): PlannedAction => ({
  action: {
    type: "futures_open",
    symbol,
    coinId: "1",
    side: "long",
    leverage: 2,
    marginMusd: 50,
    stopLossPrice: 90,
  },
  accepted: true,
  ...over,
});
const H14 = "2026-12-27T14:00:00.000Z";
const H15 = "2026-12-27T15:00:00.000Z";

describe("one decision per closed candle", () => {
  it("rests a judged coin until its next candle and only when switched on", () => {
    const state = newState("r");
    const now = seen([coin("BTC", H14), coin("ETH", H14)]);
    expect(restingCoins(now, state, ON)).toEqual([]);
    noteCandleLooks(state, now);
    expect(restingCoins(now, state, ON)).toEqual(["BTC", "ETH"]);
    expect(restingCoins(now, state, DEFAULT_TRIGGER_POLICY)).toEqual([]);
    expect(
      restingCoins(seen([coin("BTC", H15), coin("ETH", H14)]), state, ON),
    ).toEqual(["ETH"]);
  });

  it("separates decisions and retries when a different range shares a bar start", () => {
    const at = "2026-12-27T12:00:00.000Z";
    const hour = seen([coin("BTC", at)]);
    const longer = coin("BTC", at);
    longer.indicatorContext!.range = "3M";
    const fourHours = seen([longer]);
    const state = newState("r");
    noteCandleLooks(state, hour);
    expect(restingCoins(fourHours, state, ON)).toEqual([]);
    const denied = [open("BTC", { accepted: false })];
    noteCandleLooks(state, fourHours, denied);
    expect(restingCoins(fourHours, state, ON)).toEqual([]);
    noteCandleLooks(state, fourHours, denied);
    expect(restingCoins(fourHours, state, ON)).toEqual(["BTC"]);
  });

  it("never rests a coin whose candle time is unknown", () => {
    const state = newState("r");
    const now = seen([coin("BTC")]);
    noteCandleLooks(state, now);
    expect(restingCoins(now, state, ON)).toEqual([]);
  });

  it("gives a refused or failed proposal one more try, a done one none", () => {
    const state = newState("r");
    const now = seen(["BTC", "ETH", "SOL", "XRP"].map((s) => coin(s, H14)));
    const planned = [
      open("BTC", { accepted: false, code: "stop_too_close" }),
      open("ETH", { executed: false }),
      open("SOL", { executed: false, executionPending: true }),
      open("XRP", { executed: true }),
    ];
    noteCandleLooks(state, now, planned);
    expect(restingCoins(now, state, ON)).toEqual(["SOL", "XRP"]);
    noteCandleLooks(state, now, planned.slice(0, 2));
    expect(restingCoins(now, state, ON)).toHaveLength(4);
  });

  it("keeps the records of rotating coins bounded, newest last", () => {
    const state = newState("r");
    for (let i = 0; i < 250; i++)
      noteCandleLooks(state, seen([coin(`C${i}`, H14)]));
    const kept = Object.keys(state.candleLooks ?? {});
    expect(kept).toHaveLength(200);
    expect(kept.at(-1)).toBe("C249");
  });

  it("keeps the most recent decision after hosted storage reorders the keys", () => {
    const state = newState("r");
    for (let i = 0; i < 199; i++)
      noteCandleLooks(state, seen([coin(`TOKEN${i}`, H14)]));
    noteCandleLooks(state, seen([coin("BTC", H14)]));
    // JSONB can return a short key first even though it was written last.
    const looks = state.candleLooks!;
    state.candleLooks = JSON.parse(
      JSON.stringify({ BTC: looks.BTC, ...looks }),
    );
    expect(Object.keys(state.candleLooks!)[0]).toBe("BTC");
    noteCandleLooks(state, seen([coin("ETH", H14)]));
    expect(restingCoins(seen([coin("BTC", H14)]), state, ON)).toEqual(["BTC"]);
    expect(state.candleLooks?.TOKEN0).toBeUndefined();
    expect(Object.keys(state.candleLooks!)).toHaveLength(200);
  });

  it("wakes the model only for coins with a fresh candle", () => {
    const setup = (symbol: string) => ({
      symbol,
      kind: "breakout" as const,
      bias: "long" as const,
      strength: 0.8,
      note: "x",
    });
    const base = seen([coin("BTC", H14), coin("ETH", H14)], {
      setups: [setup("BTC")],
      openPositions: [
        {
          venue: "futures",
          id: 1,
          symbol: "ETH",
          side: "long",
          status: "open",
        },
      ],
    });
    const gate = (restingCoins?: string[]) =>
      evaluateGate({ ...base, restingCoins }, newState("r"), ON, 1_000);
    expect(gate().codes).toContain("PRICE_BREAKOUT");
    expect(gate(["BTC"]).codes).toEqual(["POSITION_OPEN"]);
    expect(gate(["BTC", "ETH"])).toMatchObject({
      fire: false,
      reason: "waiting for the next candle",
    });
  });

  it("refuses a new entry on a judged candle, never an exit or an add", () => {
    const spec = parseSkill(renderFolderOfOne("a", "conservative")).spec;
    const held = {
      venue: "futures" as const,
      id: 7,
      symbol: "BTC",
      side: "long" as const,
      status: "open",
      marginMusd: 50,
    };
    const check = (
      action: PlannedAction["action"],
      observation: Partial<Observation>,
    ) =>
      validateAction(action, {
        spec,
        observation: seen([coin("BTC", H14)], observation),
        quote: {
          eligible: true,
          freshness: { status: "fresh" },
          entryPrice: 100,
        },
        decisionConfidence: 0.9,
        riskIncreasesThisCycle: 0,
        riskIncreasesToday: 0,
        openCount: 0,
        cashAvailableMusd: 1_000,
        openMarginMusd: 0,
        realizedLossTodayMusd: 0,
        targetedPositionIds: [],
        targetedOrderIds: [],
      }).code;
    const entry = open("BTC", {}).action;
    expect(check(entry, {})).toBeUndefined();
    expect(check(entry, { restingCoins: ["BTC"] })).toBe(
      "candle_already_judged",
    );
    expect(
      check(
        { type: "futures_close", positionId: 7 },
        { restingCoins: ["BTC"], openPositions: [held] },
      ),
    ).toBeUndefined();
    const choices = (openPositions: Observation["openPositions"]) =>
      futuresEntryChoices(
        seen([coin("BTC", H14)], { restingCoins: ["BTC"], openPositions }),
      );
    expect(choices([]).blocked).toEqual([
      { symbol: "BTC", code: "candle_already_judged" },
    ]);
    expect(choices([held]).blocked).toEqual([]);
  });

  it("tells the model the rule, and only an agent that has it", () => {
    const spec = parseSkill(renderFolderOfOne("a", "conservative")).spec;
    expect(buildSystemPrompt(spec, "p")).not.toContain("ONE DECISION PER");
    spec.triggerPolicy = ON;
    spec.data = { ...spec.data, indicatorRange: "1M" };
    expect(buildSystemPrompt(spec, "p")).toMatch(
      /ONE DECISION PER CANDLE: you judge each coin once when its 1-hour candle closes/,
    );
  });
});

describe("one decision per closed candle, through the cycle", () => {
  const ok = (data: unknown) => ({ ok: true, status: 200, data });
  const LAST = Date.parse(H14) / 1000;
  const bars = (last: number) =>
    Array.from({ length: 60 }, (_, i) => ({
      t: last - (59 - i) * 3600,
      o: 100 + i,
      h: 101 + i,
      l: 99 + i,
      c: 101 + i,
      v: 1,
    }));

  function setup(decision: unknown) {
    let last = LAST;
    const answers: unknown[] = [];
    const decide = vi.fn(async () => {
      answers.push(decision);
      return { ok: true as const, text: JSON.stringify(decision) };
    });
    const client = {
      me: async () => ok({ scopes: ["read", "trade:futures"] }),
      portfolio: async () =>
        ok({ equity: { totalUsd: 50_000, availableUsd: 10_000 } }),
      wallet: async () => ok({ usdt: { available: 10_000 } }),
      futuresPositions: async () => ok({ positions: [] }),
      trades: async () => ok({ asOf: H15, trades: [] }),
      openOrders: async () => ok({ orders: [] }),
      pmPositions: async () => ok({ positions: [] }),
      resolve: async (q: string) =>
        ok({ match: { coinId: "1", slug: "bitcoin", name: q } }),
      market: async () =>
        ok({
          price: { usd: 160, change1h: 1, change24h: 3 },
          observation: { freshness: { status: "fresh" } },
        }),
      candles: async () => ok({ range: "1M", candles: bars(last) }),
      futuresQuote: async () =>
        ok({
          eligible: true,
          entryPrice: 160,
          liquidationPrice: 90,
          observation: { freshness: { status: "fresh" } },
        }),
    } as unknown as CoinRithmClient;
    const spec = parseSkill(renderFolderOfOne("a", "conservative")).spec;
    spec.capabilities = ["indicators"];
    spec.venues = ["futures"];
    spec.risk.watchlist = ["BTC"];
    spec.data = { ...spec.data, indicatorRange: "1M" };
    spec.triggerPolicy = { ...ON, debounceMinutes: 0 };
    const deps: RunnerDeps = {
      client,
      provider: { label: "fake", decide } as unknown as RunnerDeps["provider"],
      spec,
      mergedProse: "strategy",
      state: newState("run-1"),
      live: false,
    };
    return { decide, cycle: () => runCycle(deps), next: () => (last += 3600) };
  }

  it("asks once, waits for free, and asks again on the next candle", async () => {
    const run = setup({ decision: "skip", reason: "no edge" });
    expect((await run.cycle()).skipReason).toBe("no edge");
    const waiting = await run.cycle();
    expect(waiting.skipReason).toContain("waiting for the next candle");
    expect(run.decide).toHaveBeenCalledTimes(1);
    run.next();
    await run.cycle();
    expect(run.decide).toHaveBeenCalledTimes(2);
  });

  it("lets a refused proposal be corrected once on the same candle", async () => {
    const run = setup({
      decision: "act",
      confidence: 0.9,
      actions: [
        {
          type: "futures_open",
          symbol: "BTC",
          side: "long",
          leverage: 2,
          marginMusd: 50,
          stopLossPrice: 170,
          confidence: 0.9,
        },
      ],
    });
    for (let i = 0; i < 4; i++) await run.cycle();
    expect(run.decide).toHaveBeenCalledTimes(2);
  });
});
