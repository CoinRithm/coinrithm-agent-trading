import { beforeEach, describe, expect, it } from "vitest";
import {
  clearPmCalibrationCache,
  expandPmMarkets,
  horizonPmRows,
  isHeadToHeadMarket,
  observe,
  PM_HORIZON_PAGE_SIZE,
} from "./observe.js";
import { parseSkill } from "./skill.js";
import { renderFolderOfOne } from "./templates.js";
import { newState } from "./state.js";
import { CoinRithmClient } from "./client.js";

// The horizon board (risk.pmMaxDaysToClose). Rows follow the shape of
// GET /api/agent/pm/discover (backend-v2 controllers/agent/predictionMarkets):
// event-level source, slug, title, endDate, volume24h, liquidity, and the
// quoteable id nested at outcomes[].externalMarketId with probability 0..100.
// Titles, outcome counts and volumes are the ones production listed on
// 2026-12-28 (read-only), with end dates moved next to the test clock.

const NOW = Date.parse("2026-12-28T21:00:00.000Z");
const inDays = (days: number, nowMs = NOW) =>
  new Date(nowMs + days * 86_400_000).toISOString();

const event = (
  source: string,
  slug: string,
  title: string,
  endDate: string | null,
  volume24h: number,
  probabilities: number[],
) => ({
  source,
  slug,
  title,
  endDate,
  volume24h,
  liquidity: 10_000,
  eligible: true,
  pinned: false,
  freshness: { status: "fresh", ageSeconds: 30 },
  outcomes: probabilities.map((probability, i) => ({
    externalMarketId: `${slug}:${i}`,
    name: probabilities.length === 2 ? ["Yes", "No"][i] : `Step ${i + 1}`,
    probability,
    eligible: true,
  })),
});

// What the one-coin search returned all week: races that close in 2028.
const coinPage = (nowMs = NOW) => ({
  data: [
    event(
      "kalshi",
      "kxbtc25vs100-btc-27dec31",
      "Will BTC hit $25,000 before $100,000?",
      inDays(368, nowMs),
      15_330,
      [35, 65],
    ),
    event(
      "kalshi",
      "kxbtc401k-31dec26",
      "Will a Fortune 500 firm announce a Bitcoin 401(k) option before 2027?",
      inDays(3.3, nowMs),
      43_105,
      [4, 96],
    ),
  ],
});

// The first page ordered by 24 h volume.
const volumePage = (nowMs = NOW) => ({
  data: [
    event(
      "kalshi",
      "kxncaafgame-26dec28armyvt",
      "Army vs Virginia Tech",
      inDays(2, nowMs),
      10_300_000,
      [48, 52],
    ),
    event(
      "kalshi",
      "kxncaafspread-26dec28armyvt",
      "Army vs Virginia Tech: Spread",
      inDays(2, nowMs),
      4_100_000,
      [50, 50],
    ),
    event(
      "polymarket",
      "will-the-us-invade-cuba-in-2026",
      "Will the U.S. invade Cuba in 2026?",
      inDays(3.3, nowMs),
      2_302_088,
      [5, 95],
    ),
    event(
      "kalshi",
      "kxbtcy-27jan0100",
      "Bitcoin price at the end of 2026",
      inDays(3.3, nowMs),
      1_235_047,
      [1, 2, 9, 56, 24, 6, 1],
    ),
    event(
      "polymarket",
      "presidential-election-winner-2028",
      "Presidential Election Winner 2028",
      inDays(680, nowMs),
      900_000,
      [30, 28],
    ),
    event(
      "kalshi",
      "kxfeddecision-27jan",
      "Fed decision in Jan 2027?",
      inDays(29.9, nowMs),
      703_413,
      [88, 9, 2, 1, 0],
    ),
    event(
      "polymarket",
      "no-end-date-market",
      "Will the agency publish the report?",
      null,
      650_000,
      [40, 60],
    ),
  ],
});

describe("head-to-head game titles", () => {
  it("matches games and their side markets, and nothing else on the board", () => {
    for (const title of [
      "Army vs Virginia Tech",
      "Army vs Virginia Tech: Spread",
      "New York G vs Detroit: Total Points",
      "Lakers vs. Celtics",
    ])
      expect(isHeadToHeadMarket({ title })).toBe(true);
    for (const title of [
      "Will the U.S. invade Cuba in 2026?",
      "Bitcoin price at the end of 2026",
      "Fed decision in Jan 2027?",
      "How many EVs will be sold in 2026?",
      "NFC North Division Winner",
    ])
      expect(isHeadToHeadMarket({ title })).toBe(false);
  });
});

describe("expandPmMarkets, likeliest outcomes", () => {
  it("keeps the first three as listed unless asked for the likeliest", () => {
    const ladder = { data: [volumePage().data[3]] };
    expect(
      expandPmMarkets(ladder, new Set()).map((m) => m.probability),
    ).toEqual([0.01, 0.02, 0.09]);
    expect(
      expandPmMarkets(ladder, new Set(), 2).map((m) => m.probability),
    ).toEqual([0.56, 0.24]);
  });
});

describe("horizonPmRows", () => {
  const rows = () => [
    ...expandPmMarkets(coinPage(), new Set(), 2),
    ...expandPmMarkets(volumePage(), new Set(), 2),
  ];

  it("keeps known closes inside the horizon, most traded event first", () => {
    const board = horizonPmRows(rows(), { nowMs: NOW, maxDaysToClose: 30 });
    expect(board.map((m) => `${m.slug} ${m.probability}`)).toEqual([
      "kxncaafgame-26dec28armyvt 0.52",
      "kxncaafgame-26dec28armyvt 0.48",
      "kxncaafspread-26dec28armyvt 0.5",
      "kxncaafspread-26dec28armyvt 0.5",
      "will-the-us-invade-cuba-in-2026 0.95",
      "will-the-us-invade-cuba-in-2026 0.05",
      "kxbtcy-27jan0100 0.56",
      "kxbtcy-27jan0100 0.24",
      "kxfeddecision-27jan 0.88",
      "kxfeddecision-27jan 0.09",
      "kxbtc401k-31dec26 0.96",
      "kxbtc401k-31dec26 0.04",
    ]);
  });

  it("drops a market past the horizon, one without a close, and a repeat", () => {
    const board = horizonPmRows([...rows(), ...rows()], {
      nowMs: NOW,
      maxDaysToClose: 30,
    });
    const slugs = new Set(board.map((m) => m.slug));
    expect(slugs.has("kxbtc25vs100-btc-27dec31")).toBe(false);
    expect(slugs.has("presidential-election-winner-2028")).toBe(false);
    expect(slugs.has("no-end-date-market")).toBe(false);
    expect(board).toHaveLength(12);
  });

  it("leaves out a market that closes inside the close cutoff", () => {
    const soon = expandPmMarkets(
      {
        data: [
          event(
            "kalshi",
            "closes-in-five-minutes",
            "Will the bill pass today?",
            new Date(NOW + 5 * 60_000).toISOString(),
            900_000,
            [40, 60],
          ),
        ],
      },
      new Set(),
      2,
    );
    expect(
      horizonPmRows(soon, { nowMs: NOW, maxDaysToClose: 30 }),
    ).toHaveLength(2);
    expect(
      horizonPmRows(soon, {
        nowMs: NOW,
        maxDaysToClose: 30,
        minMinutesToClose: 10,
      }),
    ).toHaveLength(0);
  });

  it("narrows with the horizon", () => {
    const board = horizonPmRows(rows(), { nowMs: NOW, maxDaysToClose: 7 });
    expect(board.some((m) => m.slug === "kxfeddecision-27jan")).toBe(false);
    expect(board.some((m) => m.slug === "kxbtcy-27jan0100")).toBe(true);
  });
});

describe("observe with risk.pmMaxDaysToClose", () => {
  const okData = (data: unknown) => ({ ok: true, status: 200, data });
  const base = {
    ...parseSkill(renderFolderOfOne("a", "conservative")).spec,
    capabilities: [] as ReturnType<typeof parseSkill>["spec"]["capabilities"],
  };
  type Query = { q?: string; limit?: number; offset?: number; sort?: string };

  const fakeClient = (
    calls: Query[],
    discover?: (q: Query) => unknown,
  ): CoinRithmClient =>
    ({
      me: async () => okData({ scopes: ["trade:pm", "trade:futures"] }),
      portfolio: async () =>
        okData({ equity: { totalUsd: 50000, availableUsd: 1000 } }),
      wallet: async () => okData({ usdt: { available: 1000 } }),
      futuresPositions: async () => okData({ positions: [] }),
      trades: async () =>
        okData({ asOf: "2026-12-28T21:00:00.000Z", trades: [] }),
      resolve: async (q: string) => okData({ match: { coinId: "1", name: q } }),
      market: async () =>
        okData({
          price: { usd: 49000 },
          observation: { freshness: { status: "fresh" } },
        }),
      performance: async () => ({ ok: false, status: 503, data: null }),
      pmPositions: async () => okData({ positions: [] }),
      discoverPmMarkets: async (q: Query) => {
        calls.push(q);
        if (discover) return discover(q);
        if (q.sort === "volume24h_desc")
          return okData(q.offset ? { data: [] } : volumePage(Date.now()));
        return okData(coinPage(Date.now()));
      },
    }) as unknown as CoinRithmClient;

  const pmOnly = {
    ...base,
    venues: ["pm"] as ("spot" | "futures" | "pm")[],
    model: { provider: "nvidia" as const, name: "test-model" },
    risk: { ...base.risk, pmMaxDaysToClose: 30, pmMinMinutesToClose: 10 },
  };

  beforeEach(() => clearPmCalibrationCache());

  it("uses a successful volume page when the coin search and the other page fail", async () => {
    const calls: Query[] = [];
    const client = fakeClient(calls, (q) =>
      q.sort && q.offset
        ? okData(volumePage(Date.now()))
        : { ok: false, status: 503, data: null },
    );
    const { observation } = await observe(client, pmOnly, newState("r"));
    expect(observation.pmMarkets.map((m) => m.slug)).toContain(
      "kxfeddecision-27jan",
    );
    expect(calls).toHaveLength(3);
  });

  it("selects both refs from one snapshot even when the top two change", async () => {
    const snapshot = (wide: boolean) => ({
      ...event(
        "kalshi",
        "coin-price",
        "Bitcoin in January?",
        inDays(5, Date.now()),
        1000,
        wide ? [10, 12, 43, 35] : [45, 36, 9, 10],
      ),
      freshness: {
        status: "fresh",
        asOf: wide ? "2026-12-28T21:00:00Z" : "2026-12-28T20:59:00Z",
      },
    });
    const client = fakeClient([], (q) =>
      okData({ data: q.offset ? [] : [snapshot(!!q.sort)] }),
    );
    const { observation } = await observe(client, pmOnly, newState("r"));
    expect(observation.pmMarkets.map((m) => m.probability)).toEqual([
      0.43, 0.35,
    ]);
  });

  it("keeps games off both coin searches on a wide board", async () => {
    const game = event(
      "kalshi",
      "fixture",
      "Bitcoin FC vs Lions",
      inDays(4, Date.now()),
      1000,
      [52, 48],
    );
    const client = fakeClient([], (q) =>
      okData({ data: q.sort ? [] : [game] }),
    );
    const { observation } = await observe(client, pmOnly, newState("r"));
    expect(observation.pmMarkets).toEqual([]);
  });

  it("leaves a newer ineligible event out even on the secondary search", async () => {
    const old = event(
      "kalshi",
      "coin-price",
      "Bitcoin in January?",
      inDays(4, Date.now()),
      1000,
      [52, 48],
    );
    const newer = {
      ...old,
      eligible: false,
      freshness: { status: "fresh", asOf: "2026-12-28T21:00:00Z" },
    };
    const client = fakeClient([], (q) =>
      okData({ data: [q.sort ? newer : old] }),
    );
    const { observation } = await observe(client, pmOnly, newState("r"));
    expect(observation.pmMarkets).toEqual([]);
  });

  it("ranks after the held filter without changing the legacy three-line limit", () => {
    const sample = event(
      "kalshi",
      "coin-price",
      "Bitcoin in January?",
      inDays(5),
      1000,
      [50, 30, 5, 15],
    );
    const held = new Set(["kalshi|coin-price|coin-price:0"]);
    expect(
      expandPmMarkets({ data: [sample] }, held, 2).map((m) => m.probability),
    ).toEqual([0.3, 0.15]);
    expect(
      expandPmMarkets({ data: [sample] }, held).map((m) => m.probability),
    ).toEqual([0.3, 0.05]);
  });

  it("shows a prediction-only agent the most traded markets inside the horizon", async () => {
    const calls: Query[] = [];
    const { observation } = await observe(
      fakeClient(calls),
      pmOnly,
      newState("r"),
    );
    expect(calls.filter((q) => q.sort === "volume24h_desc")).toEqual([
      { sort: "volume24h_desc", limit: PM_HORIZON_PAGE_SIZE, offset: 0 },
      {
        sort: "volume24h_desc",
        limit: PM_HORIZON_PAGE_SIZE,
        offset: PM_HORIZON_PAGE_SIZE,
      },
    ]);
    expect(
      observation.pmMarkets.map((m) => `${m.ref} ${m.slug} ${m.probability}`),
    ).toEqual([
      "pm1 will-the-us-invade-cuba-in-2026 0.95",
      "pm2 will-the-us-invade-cuba-in-2026 0.05",
      "pm3 kxbtcy-27jan0100 0.56",
      "pm4 kxbtcy-27jan0100 0.24",
      "pm5 kxfeddecision-27jan 0.88",
      "pm6 kxfeddecision-27jan 0.09",
      "pm7 kxbtc401k-31dec26 0.96",
      "pm8 kxbtc401k-31dec26 0.04",
    ]);
  });

  it("keeps the coin board of an agent that also trades coins, inside the horizon", async () => {
    const calls: Query[] = [];
    const { observation } = await observe(
      fakeClient(calls),
      { ...pmOnly, venues: ["pm", "futures"] },
      newState("r"),
    );
    expect(calls.some((q) => q.sort === "volume24h_desc")).toBe(false);
    expect(observation.pmMarkets.map((m) => m.slug)).toEqual([
      "kxbtc401k-31dec26",
      "kxbtc401k-31dec26",
    ]);
  });

  it("changes nothing for an agent without a horizon", async () => {
    const calls: Query[] = [];
    const { observation } = await observe(
      fakeClient(calls),
      { ...pmOnly, risk: base.risk },
      newState("r"),
    );
    expect(calls.some((q) => q.sort === "volume24h_desc")).toBe(false);
    expect(observation.pmMarkets.map((m) => m.slug)).toEqual([
      "kxbtc25vs100-btc-27dec31",
      "kxbtc25vs100-btc-27dec31",
      "kxbtc401k-31dec26",
      "kxbtc401k-31dec26",
    ]);
  });
});
