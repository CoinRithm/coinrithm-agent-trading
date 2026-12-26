// The promise to hosted customers: an agent that keeps the first prompt
// (promptV1) asks its model exactly what it asked before the corrections in
// prompt.ts, setups.ts and decision.ts, and reads nothing more from the API.
// fixtures/promptV1.json was rendered by the code of commit d37dea5, the last
// one before them. If a test fails here, customers' agents changed: fix the
// code. Do not render the fixture again.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CAPITAL_VALUATION_BASIS } from "./capitalSizing.js";
import type { CoinRithmClient } from "./client.js";
import { clearPmCalibrationCache } from "./observe.js";
import { buildSystemPrompt, buildUserPrompt } from "./prompt.js";
import { selectProvider, type DecideInput } from "./providers.js";
import { runCycle } from "./runner.js";
import { scanSetups } from "./setups.js";
import { parseSkill } from "./skill.js";
import { newState } from "./state.js";
import { renderFolderOfOne } from "./templates.js";
import type {
  AgentSpec,
  Observation,
  OpenPosition,
  RunState,
  Venue,
  WatchEntry,
} from "./types.js";

const recorded = JSON.parse(
  readFileSync(new URL("./fixtures/promptV1.json", import.meta.url), "utf8"),
);
const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

const NOW = "2026-12-26T12:00:30.000Z";
const AS_OF = "2026-12-26T12:00:00.000Z";
const ok = (data: unknown) => ({ ok: true, status: 200, data });
const fresh = { status: "fresh", asOf: AS_OF, ageSeconds: 30 };

// 288 five-minute bars: a slope with a small wave, so RSI stays readable.
const bars = (first: number, step: number, wave: number) =>
  Array.from({ length: 288 }, (_, i) => {
    const c = first + i * step + [0, 1, 0, -1][i % 4]! * wave;
    return {
      t: Date.parse(AS_OF) / 1000 - (288 - i) * 300,
      o: c,
      h: c + wave / 2,
      l: c - wave / 2,
      c,
      v: 1_000_000,
      vm: 0,
    };
  });
// A steady climb, two flat tapes, a slide deep enough to read oversold and a
// discovered mover.
const COINS: Record<
  string,
  { id: string; slug: string; usd: number; day: number; bars: unknown[] }
> = {
  BTC: {
    id: "1",
    slug: "bitcoin",
    usd: 101_440,
    day: 3.4,
    bars: bars(100_000, 5, 40),
  },
  ETH: {
    id: "1027",
    slug: "ethereum",
    usd: 3_300,
    day: 0.2,
    bars: bars(3_300, 0, 6),
  },
  SOL: {
    id: "5426",
    slug: "solana",
    usd: 171.2,
    day: -7.1,
    bars: bars(200, -0.1, 0.2),
  },
  LTC: {
    id: "2",
    slug: "litecoin",
    usd: 118,
    day: -1.4,
    bars: bars(118, 0, 0.3),
  },
  PUMP: {
    id: "777",
    slug: "pump",
    usd: 0.0321,
    day: 41.5,
    bars: bars(0.02, 0.00004, 0.0002),
  },
};
const coinById = (id: string) =>
  Object.values(COINS).find((coin) => coin.id === id)!;

function api(reads: Record<string, unknown> = {}) {
  return {
    credentialFingerprint: () => "prompt-v1-fixture",
    me: async () =>
      ok({ keyId: 5, scopes: ["read", "trade:futures", "trade:spot"] }),
    portfolio: async () =>
      ok({ equity: { totalUsd: 50_000, availableUsd: 50_000 } }),
    wallet: async () => ok({ usdt: { available: 50_000 } }),
    futuresPositions: async () => ok({ positions: [] }),
    trades: async () => ok({ asOf: AS_OF, trades: [] }),
    resolve: async (symbol: string) =>
      ok({
        match: COINS[symbol] && {
          coinId: COINS[symbol].id,
          name: symbol,
          slug: COINS[symbol].slug,
        },
      }),
    market: async (id: string) =>
      ok({
        price: {
          usd: coinById(id).usd,
          change1h: 0.4,
          change24h: coinById(id).day,
          change7d: 5.5,
          marketCapUsd: 2_000_000_000,
        },
        coin: { categories: ["Layer 1"], marketCapRank: 12 },
        observation: { freshness: fresh },
        fearGreed: { value: 71, label: "Greed", fetchedAt: AS_OF },
      }),
    candles: async (id: string) =>
      ok({ range: "1D", candles: coinById(id).bars }),
    // The first six are looked up (five unknown), the last is context only.
    cryptoMovers: async () =>
      ok([
        { symbol: "PUMP", name: "Pump", slug: "pump", ucid: "777" },
        ...["MOON", "STAR", "DUST", "NOVA", "AURA", "ZETA"].map((symbol) => ({
          symbol,
          change24h: "28.9",
        })),
      ]),
    agentNews: async () =>
      ok({
        items: [
          {
            title: "Bitcoin fund inflows reach a new high",
            source: "Example Wire",
            sentiment: "bullish",
            importance: 8,
            ageMinutes: 45,
            publishedAt: "2026-12-26T11:15:00.000Z",
            coins: ["bitcoin"],
          },
        ],
      }),
    openOrders: async () => ok({ orders: [] }),
    pmPositions: async () => ok({ positions: [], recentlyResolved: [] }),
    discoverPmMarkets: async () =>
      ok({
        data: [
          {
            source: "kalshi",
            slug: "btc-120k-january",
            title: "Bitcoin above $120,000 on January 31?",
            endDate: "2027-01-31T17:00:00.000Z",
            volume24h: 125_400,
            liquidity: 80_100,
            freshness: fresh,
            resolution: {
              published: true,
              rules: "Resolves to Yes if the index is above 120,000.",
              settlementSource: "Example Index",
            },
            outcomes: [
              { externalMarketId: "k-yes", name: "Yes", probability: 22 },
              { externalMarketId: "k-no", name: "No", probability: 78 },
            ],
          },
        ],
      }),
    performance: async () =>
      ok({
        pmCalibration: {
          settled: 40,
          brierAgent: 0.24,
          brierMarket: 0.21,
          meanForecastPct: 61,
          winRatePct: 52,
          bands: [
            {
              fromPct: 50,
              toPct: 60,
              n: 12,
              meanForecastPct: 55,
              winRatePct: 41,
            },
          ],
        },
      }),
    ...reads,
  };
}

interface Case {
  edit: (spec: AgentSpec) => void;
  reads?: Record<string, unknown>;
  state?: Partial<RunState>;
}

const buckets = {
  available: 40_000,
  frozen: 0,
  frozenPm: 500,
  frozenFutures: 1_000,
};
const btcLong = {
  id: 7,
  walletId: 42,
  coin: { ucid: "1", symbol: "BTC" },
  side: "long",
  status: "open",
  leverage: 2,
  marginMusd: 1_000,
  unrealizedPnlMusd: 34.6,
  entryPrice: 99_800,
  markPrice: 101_440,
  liquidationPrice: 51_000,
  stopLossPrice: 98_000,
  takeProfitPrice: 106_000,
  openedAt: "2026-12-26T06:00:00.000Z",
};
const solLong = {
  ...btcLong,
  id: 8,
  coin: { ucid: "5426", symbol: "SOL" },
  marginMusd: 50,
  unrealizedPnlMusd: -12.2,
  entryPrice: 180,
  markPrice: 171.2,
  liquidationPrice: 95,
  stopLossPrice: 165,
  takeProfitPrice: 210,
};

// 0.1 BTC and 83 LTC, 10 of them already up for sale: 19,938 mUSD together.
const BTC_OWNED = {
  coinId: "1",
  available: 0.1,
  frozen: 0,
  avgCostUsd: 96_120.123456789,
};
const LTC_OWNED = { coinId: "2", available: 73, frozen: 10, avgCostUsd: 104.5 };
const ETH_BUY = {
  id: 33,
  side: "buy",
  orderType: "limit",
  coinId: "1027",
  limitPrice: 3_100,
  stopPrice: null,
  quantity: 0.5,
  quantityFilled: 0,
  triggered: null,
  createdAt: "2026-12-26T09:00:00.000Z",
};
const LTC_SELL = {
  ...ETH_BUY,
  id: 34,
  side: "sell",
  coinId: "2",
  limitPrice: 131,
  quantity: 10,
};

const CASES: Record<string, Case> = {
  "capital policy": {
    edit: (spec) => {
      spec.venues = ["futures", "spot", "pm"];
      spec.capabilities = ["indicators", "news", "universe_scan"];
      spec.risk.perTradeMarginMusd = 10_000;
      spec.risk.maxConcurrentPositions = 4;
      spec.limits.maxOpenMarginMusd = 20_000;
      spec.killSwitch.maxDrawdownMusd = 0;
      spec.objective = { primary: "risk_adjusted" };
      spec.capitalSizing = {
        version: "equity_fraction_v1",
        futuresRiskPct: 0.75,
        pmMaxLossPct: 2,
        perTicketCapitalPct: 6,
        totalCapitalPct: 40,
        cashReservePct: 20,
        minRewardRisk: 1.5,
        highConviction: {
          minConfidence: 0.85,
          perTicketCapitalPct: 30,
          futuresRiskPct: 3,
        },
      };
    },
    reads: {
      portfolio: async () =>
        ok({
          walletId: 42,
          bookScope: "api_key",
          equity: {
            ...buckets,
            totalUsd: 42_500,
            valuationBasis: CAPITAL_VALUATION_BASIS,
            spotValuationComplete: true,
          },
        }),
      wallet: async () => ok({ walletId: 42, usdt: buckets }),
      futuresPositions: async () => ok({ positions: [btcLong] }),
      openOrders: async () =>
        ok({
          orders: [
            {
              id: 31,
              coinId: "1027",
              side: "buy",
              quantity: 0.5,
              orderType: "limit",
            },
          ],
        }),
      pmPositions: async () =>
        ok({
          positions: [
            {
              id: 41,
              walletId: 42,
              source: "polymarket",
              eventSlug: "eth-5k",
              eventTitle: "Ethereum above $5,000 in January?",
              outcome: { externalMarketId: "p-no" },
              side: "yes",
              status: "open",
              stakeMusd: 500,
              unrealizedPnl: -20,
              entryProbability: 64,
              currentProbability: 61,
              eventEndDate: "2027-01-31T23:00:00.000Z",
              openedAt: "2026-12-25T10:00:00.000Z",
            },
          ],
          recentlyResolved: [
            {
              id: 39,
              eventTitle: "Solana above $250 on Christmas Day?",
              side: "yes",
              status: "settled_loss",
              pnlMusd: -120,
              stakeMusd: 120,
            },
          ],
        }),
    },
    state: {
      cursor: "2026-12-26T11:55:00.000Z",
      journal: [{ at: AS_OF, did: "opened long BTC pos#7" }],
      lastRejections: [
        {
          at: AS_OF,
          action: "futures_open ETH long",
          code: "capital_quote_reward_risk_too_low",
        },
      ],
      theses: {
        "futures:7": {
          summary: "breakout holds above the old range",
          invalidation: { priceBelow: 98_500, maxHoldMinutes: 2_880 },
          venue: "futures",
          positionId: 7,
          openedAt: "2026-12-26T06:00:00.000Z",
        },
      },
    },
  },
  "prediction markets only": {
    edit: (spec) => {
      spec.venues = ["pm"];
      spec.capabilities = ["news"];
      spec.risk.pmMinEntryProbabilityPct = 20;
      spec.risk.pmMinEdgeGapPct = 16;
      spec.risk.pmMaxOpenPerEvent = 1;
      spec.objective = { primary: "calibration" };
    },
  },
  "spot holder": {
    edit: (spec) => {
      spec.venues = ["spot"];
      // Enough rows for the compact tables to pay off.
      spec.risk.watchlist = ["BTC", "ETH", "SOL", "LTC", "PUMP"];
      spec.objective = { primary: "drawdown_control" };
    },
    // 20,000 mUSD of the equity sits in coins, one of them up for sale.
    reads: {
      wallet: async () => ok({ usdt: { available: 30_000 } }),
      openOrders: async () =>
        ok({
          orders: [
            {
              id: 32,
              coinId: "1",
              side: "sell",
              quantity: 0.1,
              orderType: "limit",
            },
          ],
        }),
    },
  },
  // The same book in the words the API really uses. The first prompt never
  // read `rows`, so it tells this agent that it has no resting orders.
  "spot holder, live answers": {
    edit: (spec) => {
      spec.venues = ["spot"];
      spec.risk.watchlist = ["BTC", "ETH", "SOL", "LTC", "PUMP"];
    },
    reads: {
      portfolio: async () =>
        ok({
          walletId: 42,
          equity: {
            totalUsd: 50_000,
            available: 28_450,
            frozen: 1_550,
            frozenPm: 0,
            frozenFutures: 0,
            cashTotal: 30_000,
            spotValuationComplete: true,
          },
        }),
      wallet: async (query?: { coinId?: string }) =>
        ok({
          walletId: 42,
          usdt: { coinId: "825", available: 28_450, frozen: 1_550 },
          coin: { "1": BTC_OWNED, "2": LTC_OWNED }[query?.coinId ?? ""] ?? null,
        }),
      openOrders: async () => ok({ asOf: AS_OF, rows: [ETH_BUY, LTC_SELL] }),
    },
  },
  "futures without a policy": {
    edit: (spec) => {
      spec.risk.direction = "long_only";
      spec.risk.blocklist = ["XRP"];
      spec.capabilities = ["indicators", "universe_scan"];
    },
    reads: { futuresPositions: async () => ok({ positions: [solLong] }) },
  },
  "futures slots used up": {
    edit: (spec) => {
      spec.venues = ["futures", "pm"];
      spec.risk.maxConcurrentPositions = 1;
    },
    reads: { futuresPositions: async () => ok({ positions: [btcLong] }) },
  },
};

// One real cycle against the stub API and a stub model endpoint.
async function cycle({ edit, reads, state }: Case, promptV1 = true) {
  const spec = parseSkill(renderFolderOfOne("fixture", "conservative")).spec;
  spec.model = {
    provider: "nvidia",
    name: "nvidia/nemotron-3.5-super-vl-120b-a12b",
  };
  spec.triggerPolicy = {
    mode: "always",
    skipLlmWhenNoTrigger: false,
    alwaysManageOpenPositions: true,
    maxLlmCallsPerHour: 0,
    debounceMinutes: 0,
    pmEvalCooldownMinutes: 0,
  };
  edit(spec);
  const requests: string[] = [];
  const asked: DecideInput[] = [];
  const answer = {
    decision: "skip",
    confidence: 0.5,
    reason: "nothing to do",
    rationale: "No action this cycle.",
    actions: [],
  };
  const model = selectProvider(
    spec,
    { NVIDIA_API_KEY: "test" },
    async (_url, init) => {
      requests.push(String(init?.body));
      const call = {
        name: "submit_trading_decision",
        arguments: JSON.stringify(answer),
      };
      return new Response(
        JSON.stringify({
          choices: [{ message: { tool_calls: [{ function: call }] } }],
        }),
      );
    },
  );
  const calls: string[] = [];
  const client = Object.fromEntries(
    Object.entries(api(reads)).map(([name, read]) => [
      name,
      (...args: unknown[]) => {
        calls.push(name);
        return (read as (...a: unknown[]) => unknown)(...args);
      },
    ]),
  );
  const result = await runCycle({
    client: client as unknown as CoinRithmClient,
    provider: {
      label: model.label,
      decide: (input) => {
        asked.push(input);
        return model.decide(input);
      },
    },
    spec,
    mergedProse: "Trade the plan. Protect the book.",
    state: { ...newState("fixture"), ...structuredClone(state) },
    live: false,
    compactPromptTables: true,
    observeOptions: { riskReadsV1: true },
    promptV1,
  });
  expect(result.decision).toBe("skip");
  expect(requests).toHaveLength(1);
  return { request: requests[0]!, compact: asked[0]!.compactUser, calls };
}

// The request with its prompts split into lines, so that a failure names the
// line that changed.
const readable = (request: string) => {
  const body = JSON.parse(request);
  for (const message of body.messages)
    message.content = message.content.split("\n");
  return body;
};

const VENUES: Venue[][] = [
  ["futures"],
  ["spot"],
  ["pm"],
  ["futures", "spot"],
  ["futures", "pm"],
  ["spot", "pm"],
  ["futures", "spot", "pm"],
];

// Every switch the prompt builders read, in all their combinations.
function* combinations(): Generator<string> {
  const base = () =>
    parseSkill(renderFolderOfOne("fixture", "conservative")).spec;
  const policy = {
    version: "equity_fraction_v1" as const,
    futuresRiskPct: 1,
    pmMaxLossPct: 2,
    perTicketCapitalPct: 10,
    totalCapitalPct: 60,
    cashReservePct: 20,
    minRewardRisk: 2,
  };
  const goals = [
    undefined,
    "realized_pnl",
    "risk_adjusted",
    "drawdown_control",
    "calibration",
  ] as const;
  for (const venues of VENUES)
    for (const capitalSizing of [undefined, policy])
      for (const excludeActionTypes of [undefined, ["futures_open"] as const])
        for (const direction of [undefined, "long_only", "short_only"] as const)
          for (const primary of goals)
            for (const capabilities of [
              [],
              ["indicators", "news", "universe_scan", "whale_context"],
            ] as AgentSpec["capabilities"][]) {
              const spec = { ...base(), venues, capitalSizing, capabilities };
              spec.risk = { ...spec.risk, direction };
              spec.objective = primary && { primary };
              yield buildSystemPrompt(spec, "Prose.", {
                includeForecast: primary !== undefined,
                excludeActionTypes,
                promptV1: true,
              });
            }
  const watch = Object.entries(COINS).map(([symbol, coin], i): WatchEntry => ({
    symbol,
    coinId: coin.id,
    priceUsd: coin.usd,
    change24h: coin.day,
    indicators: {
      rsi14: [55, 74, 24, 50, null][i]!,
      ema20: 1,
      ema50: 1,
      aboveEma20: i !== 2,
      ema20AboveEma50: i !== 2,
      atr14: coin.usd / 80,
      brokeRecentHigh: i === 1,
      brokeRecentLow: i === 2,
      asOfClose: coin.usd,
    } as WatchEntry["indicators"],
  }));
  const position = (over: Partial<OpenPosition>): OpenPosition => ({
    venue: "futures",
    id: 7,
    symbol: "BTC",
    side: "long",
    status: "open",
    ...over,
  });
  const books: OpenPosition[][] = [
    [],
    [position({ unrealizedPnlMusd: 12.4 })],
    [position({ unrealizedPnlMusd: -12.4 })],
    [position({ side: "short" }), position({ id: 8, symbol: "SOL" })],
  ];
  for (const venues of VENUES)
    for (const openPositions of books)
      for (const capitalSizing of [undefined, policy])
        for (const excludeActionTypes of [undefined, ["futures_open"] as const])
          for (const openOrders of [
            [],
            [{ id: 3, side: "sell", quantity: 2, status: "open" }],
          ]) {
            const observation = {
              asOf: AS_OF,
              scopes: [],
              cashAvailableMusd: 30_000,
              equityMusd: 50_000,
              openPositions,
              openOrders,
              pmPositions: [],
              pmResolutions: [],
              pmMarkets: [],
              watch,
              setups: scanSetups(watch, openPositions, undefined, {
                promptV1: true,
              }),
              syncCursor: AS_OF,
              newClosedTrades: [],
              polledBeforeWrite: true,
            } as Observation;
            yield buildUserPrompt(observation, [], {
              venues,
              capitalSizing,
              excludeActionTypes,
              promptV1: true,
            });
          }
}

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse(NOW), toFake: ["Date"] });
  vi.stubEnv("HOUSE_AGENT_FORECAST_ENABLED", "true");
  clearPmCalibrationCache();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("an agent that keeps the first prompt", () => {
  it.each(Object.keys(CASES))(
    "sends the recorded request: %s",
    async (name) => {
      const { request, compact, calls } = await cycle(CASES[name]!);
      const before = recorded.cases[name];
      if (before.request) expect(readable(request)).toEqual(before.request);
      expect(calls).toEqual(before.calls);
      expect(sha256(request)).toBe(before.sha256);
      expect(sha256(compact ?? "")).toBe(before.compactSha256);
    },
  );

  it("renders every combination of venues, limits and holdings as recorded", () => {
    const hash = createHash("sha256");
    let count = 0;
    for (const prompt of combinations()) {
      hash.update(prompt).update("\0");
      count += 1;
    }
    expect({ count, sha256: hash.digest("hex") }).toEqual(
      recorded.combinations,
    );
  });
});

// Without the option the same cycles must differ, or the tests above prove
// nothing about the switch.
describe("an agent with the corrected prompt", () => {
  it.each(Object.keys(CASES))("asks something else: %s", async (name) => {
    const { request } = await cycle(CASES[name]!, false);
    expect(sha256(request)).not.toBe(recorded.cases[name].sha256);
  });

  it("shows a spot holder its orders and coins, with two reads more", async () => {
    const { request, calls } = await cycle(
      CASES["spot holder, live answers"]!,
      false,
    );
    const [, user] = JSON.parse(request).messages;
    const seen = JSON.parse(user.content.match(/```json\n(.*)\n```/)[1]);
    expect(seen.openOrders).toMatchObject([
      { id: 33, symbol: "ETH", side: "buy", limitPrice: 3_100 },
      { id: 34, symbol: "LTC", side: "sell", limitPrice: 131 },
    ]);
    expect(seen.spotHoldings).toEqual([
      {
        symbol: "LTC",
        coinId: "2",
        quantity: 73,
        inOrders: 10,
        avgCostUsd: 104.5,
        valueUsd: 9_794,
      },
      {
        symbol: "BTC",
        coinId: "1",
        quantity: 0.1,
        avgCostUsd: 96_120.123,
        valueUsd: 10_144,
      },
    ]);
    expect(calls).toEqual([
      ...recorded.cases["spot holder, live answers"].calls,
      "wallet",
      "wallet",
    ]);
  });
});
