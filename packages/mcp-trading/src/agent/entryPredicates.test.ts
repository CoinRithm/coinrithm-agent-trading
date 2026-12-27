import { describe, it, expect } from "vitest";
import {
  allowedSetups,
  entryConditionText,
  entryPredicateIssues,
  checkEntryPredicates,
  fullyRuled,
  referenceNeedsCandles,
  referenceSymbols,
  ruledSides,
  type EntryPredicate,
} from "./entryPredicates.js";
import { buildSpec, parseSkill } from "./skill.js";
import { validateSkill } from "./skillValidator.js";
import { renderFolderOfOne } from "./templates.js";
import type { Observation, ProposedAction, SetupSignal } from "./types.js";

const rule: EntryPredicate = {
  side: "short",
  metric: "change1h",
  operator: "gte",
  threshold: 2,
  maxAgeSeconds: 60,
};
const action: ProposedAction = {
  type: "futures_open",
  side: "short",
  symbol: "BTC",
  leverage: 1,
  marginMusd: 10,
};
function check(
  rules: unknown = [rule],
  watch: unknown = {
    symbol: "BTC",
    change1h: 2,
    change24h: -2,
    freshness: { status: "fresh", ageSeconds: 0 },
  },
  asOf = new Date().toISOString(),
  proposed = action,
) {
  const spec = buildSpec({ risk: { entryPredicates: rules } });
  return checkEntryPredicates(proposed, spec, {
    asOf,
    watch: watch ? [watch] : [],
  } as Observation);
}
describe("entry conditions", () => {
  it.each([
    null,
    {},
    [],
    Array(17).fill(rule),
    [null],
    [[]],
    [{ ...rule, extra: 1 }],
    [{ ...rule, side: "both" }],
    [{ ...rule, metric: "modelConfidence" }],
    [{ ...rule, symbol: "" }],
    [{ ...rule, symbol: 1 }],
    [{ ...rule, operator: "gt" }],
    [{ ...rule, threshold: "2" }],
    [{ ...rule, threshold: NaN }],
    [{ ...rule, maxAgeSeconds: "60" }],
    [{ ...rule, maxAgeSeconds: Infinity }],
    [{ ...rule, maxAgeSeconds: 0 }],
  ])("fails closed on malformed explicit rules: %j", (raw) => {
    expect(entryPredicateIssues(raw).length).toBeGreaterThan(0);
    expect(check(raw).code).toBe("entry_predicate_config");
  });
  it("validates explicit policies at load time and preserves them in the compiled spec", () => {
    const parsed = parseSkill(renderFolderOfOne("predicate", "conservative"));
    (parsed.raw.risk as Record<string, unknown>).entryPredicates = [rule];
    expect(validateSkill(parsed).valid).toBe(true);
    expect(buildSpec(parsed.raw).risk.entryPredicates).toEqual([rule]);
    (parsed.raw.risk as Record<string, unknown>).entryPredicates = [
      { ...rule, threshold: "2" },
    ];
    expect(
      validateSkill(parsed).issues.some(
        (issue) => issue.code === "entry_predicate_config",
      ),
    ).toBe(true);
  });
  it("ANDs matching predicates, with inclusive signed percentage boundaries", () => {
    expect(check().valid).toBe(true);
    expect(
      check([{ ...rule, metric: "change24h", operator: "lte", threshold: -2 }])
        .valid,
    ).toBe(true);
    expect(check([rule, { ...rule, threshold: 3 }]).code).toBe(
      "entry_predicate_false",
    );
    expect(check([{ ...rule, operator: "lte", threshold: 1 }]).code).toBe(
      "entry_predicate_false",
    );
  });
  it.each([
    null,
    { symbol: "ETH" },
    { symbol: "BTC" },
    {
      symbol: "BTC",
      change1h: 2,
      freshness: { status: "stale", ageSeconds: 0 },
    },
    ...[undefined, NaN, -1, 61].map((ageSeconds) => ({
      symbol: "BTC",
      change1h: 2,
      freshness: { status: "fresh", ageSeconds },
    })),
    ...[undefined, "2", NaN].map((change1h) => ({
      symbol: "BTC",
      change1h,
      freshness: { status: "fresh", ageSeconds: 0 },
    })),
  ])("requires finite fresh evidence: %j", (watch) => {
    expect(check([rule], watch).code).toBe("entry_predicate_evidence");
  });
  it("ages evidence while inference runs and rejects unknown observation time", () => {
    expect(check([rule], undefined, "invalid").code).toBe(
      "entry_predicate_evidence",
    );
    expect(
      check([rule], undefined, new Date(Date.now() - 61_000).toISOString())
        .code,
    ).toBe("entry_predicate_evidence");
  });
  it("applies long conditions to spot buys; leaves unmatched directions and risk reduction alone", () => {
    expect(check([{ ...rule, side: "long", threshold: 3 }]).valid).toBe(true);
    expect(
      check([{ ...rule, side: "long", threshold: 3 }], undefined, undefined, {
        type: "spot_order",
        side: "buy",
        symbol: "BTC",
        orderType: "market",
        quantity: 1,
      }).code,
    ).toBe("entry_predicate_false");
    expect(
      check(null, null, "invalid", { type: "futures_close", positionId: 1 })
        .valid,
    ).toBe(true);
    expect(
      check(null, null, "invalid", {
        type: "spot_order",
        side: "sell",
        symbol: "BTC",
        orderType: "market",
        quantity: 1,
      }).valid,
    ).toBe(true);
    expect(
      checkEntryPredicates(action, buildSpec({}), {} as Observation).valid,
    ).toBe(true);
  });
});

describe("conditions on the week and on another coin", () => {
  const rules: EntryPredicate[] = [
    { ...rule, side: "long", metric: "change7d", threshold: 3 },
    { ...rule, side: "long", symbol: "btc", metric: "change7d", threshold: 0 },
    { ...rule, metric: "change7d", operator: "lte", threshold: -3 },
  ];
  const coin = (symbol: string, change7d?: number) => ({
    symbol,
    coinId: symbol === "BTC" ? "1" : symbol,
    change7d,
    freshness: { status: "fresh", ageSeconds: 0 },
  });
  const seen = (over: Partial<Observation>) =>
    ({ asOf: new Date().toISOString(), watch: [], ...over }) as Observation;
  const spec = buildSpec({ risk: { entryPredicates: rules } });
  const open = (side: "long" | "short", observation: Observation) =>
    checkEntryPredicates(
      { ...action, symbol: "ETH", side } as ProposedAction,
      spec,
      observation,
    );

  it("measures the named coin, whether it is watched or only read for the rule", () => {
    const eth = coin("ETH", 5);
    expect(open("long", seen({ watch: [eth, coin("BTC", 1)] })).valid).toBe(
      true,
    );
    expect(
      open("long", seen({ watch: [eth], references: [coin("BTC", 1)] })).valid,
    ).toBe(true);
    const falling = open("long", seen({ watch: [eth, coin("BTC", -0.1)] }));
    expect(falling.code).toBe("entry_predicate_false");
    expect(falling.reason).toContain("BTC change7d=-0.1");
    expect(open("long", seen({ watch: [eth] }))).toMatchObject({
      code: "entry_predicate_evidence",
      reason: "fresh change7d evidence required for BTC",
    });
    // The Bitcoin rule is for longs: a short asks only about its own coin.
    expect(open("short", seen({ watch: [coin("ETH", -4)] })).valid).toBe(true);
  });

  it("requires Bitcoin itself in either source of a named BTC rule", () => {
    const eth = coin("ETH", 5);
    for (const coinId of ["3717", null]) {
      const wrong = { ...coin("BTC", 1), coinId };
      for (const observation of [
        seen({ watch: [eth, wrong] }),
        seen({ watch: [eth], references: [wrong] }),
      ]) {
        expect(open("long", observation).code).toBe("entry_predicate_evidence");
      }
    }
  });

  it("asks for a coin the agent does not watch, and only then", () => {
    const watch = seen({ watch: [coin("ETH", 5)] }).watch;
    expect(referenceSymbols(rules, watch)).toEqual(["BTC"]);
    expect(referenceSymbols(rules, [coin("BTC") as never])).toEqual([]);
    expect(referenceSymbols(undefined, watch)).toEqual([]);
    expect(referenceSymbols([{ symbol: "BTC" }], watch)).toEqual([]);
  });

  it("leaves out flags on a side the conditions forbid, and keeps held coins", () => {
    const flag = (bias: SetupSignal["bias"], held?: "long"): SetupSignal => ({
      symbol: "ETH",
      kind: "uptrend",
      bias,
      strength: 0.7,
      note: "",
      ...(held ? { held } : {}),
    });
    const flags = [flag("long"), flag("fade-short"), flag("long", "long")];
    const rising = seen({ watch: [coin("ETH", 5), coin("BTC", 1)] });
    expect(allowedSetups(flags, spec, rising)).toEqual([flags[0], flags[2]]);
    const falling = seen({ watch: [coin("ETH", -5), coin("BTC", 1)] });
    expect(allowedSetups(flags, spec, falling)).toEqual([flags[1], flags[2]]);
    expect(allowedSetups(flags, buildSpec({}), falling)).toBe(flags);
  });

  it("says the conditions in words", () => {
    expect(entryConditionText(rules)).toBe(
      "long only when change7d >= 3% and BTC change7d >= 0%; short only when change7d <= -3%",
    );
  });
});

describe("conditions on the last closed candle", () => {
  const HOUR = 3600;
  const read = {
    asOfClose: 100,
    rsi14: 45,
    ema20: 99,
    ema50: 97,
    atr14: 2,
    aboveEma20: true,
    ema20AboveEma50: true,
    brokeRecentHigh: false,
    brokeRecentLow: false,
  };
  /** A coin whose last hourly candle closed `late` seconds ago. */
  const coin = (
    symbol: string,
    indicators: Record<string, unknown> | null = {},
    over: Record<string, unknown> = {},
    late = 300,
  ) =>
    ({
      symbol,
      coinId: symbol === "BTC" ? "1" : symbol,
      change24h: 1,
      change7d: 4,
      freshness: { status: "fresh", ageSeconds: 0 },
      ...(indicators ? { indicators: { ...read, ...indicators } } : {}),
      indicatorContext: {
        range: "1M",
        nominalIntervalSeconds: HOUR,
        breakoutWindowComplete: true,
        asOf: new Date(Date.now() - (late + HOUR) * 1000).toISOString(),
      },
      ...over,
    }) as never;
  const seen = (watch: unknown[], over: Partial<Observation> = {}) =>
    ({
      asOf: new Date().toISOString(),
      watch,
      setups: [],
      openPositions: [],
      ...over,
    }) as unknown as Observation;
  const agent = (
    entryPredicates: EntryPredicate[],
    risk: Record<string, unknown> = {},
    venues = ["futures"],
  ) => buildSpec({ venues, risk: { ...risk, entryPredicates } });
  const open = (
    condition: Record<string, unknown>,
    entry: unknown,
    side: "long" | "short" = "long",
  ) =>
    checkEntryPredicates(
      { ...action, symbol: "ETH", side } as ProposedAction,
      agent([{ side, ...condition } as EntryPredicate]),
      seen([entry]),
    );
  const near = { metric: "ema50DistanceAtr", operator: "lte" };

  it.each([
    [{ metric: "ema20AboveEma50", is: true }, true],
    [{ metric: "brokeRecentLow", is: false, maxAgeSeconds: 1800 }, true],
    [{ metric: "rsi14", operator: "lte", threshold: 35 }, true],
    [{ ...near, threshold: 1 }, true],
    [{ metric: "ema20AboveEma50" }, false],
    [{ metric: "ema20AboveEma50", is: "true" }, false],
    [{ metric: "ema20AboveEma50", is: true, threshold: 1 }, false],
    [{ metric: "rsi14", is: true }, false],
    [{ metric: "rsi14", operator: "lte", threshold: 101 }, false],
    [{ ...near, threshold: -1 }, false],
    [{ ...near, threshold: 1, maxAgeSeconds: 0 }, false],
    // A price change still has to say how old it may be.
    [{ metric: "change24h", operator: "gte", threshold: 0 }, false],
    [{ metric: "atr14", operator: "gte", threshold: 0 }, false],
    // A list with one name in it reads like the name when turned into text.
    [{ metric: ["rsi14"], operator: "lte", threshold: 35 }, false],
  ])("accepts only well-formed conditions: %j", (condition, valid) => {
    expect(
      entryPredicateIssues([{ side: "long", ...condition }]).length === 0,
    ).toBe(valid);
  });

  it("reads the numbers the agent sees, with the limit included", () => {
    const rsi = { metric: "rsi14", operator: "lte", threshold: 45 };
    expect(open(rsi, coin("ETH")).valid).toBe(true);
    expect(open(rsi, coin("ETH", { rsi14: 45.1 }))).toMatchObject({
      code: "entry_predicate_false",
      reason: "ETH rsi14=45.1 does not satisfy lte 45",
    });
    // 3 away from the average with an average range of 2.
    expect(open({ ...near, threshold: 1.5 }, coin("ETH")).valid).toBe(true);
    expect(open({ ...near, threshold: 1.4 }, coin("ETH")).code).toBe(
      "entry_predicate_false",
    );
    // Far below the average is far away, not "less than 1.5".
    expect(
      open({ ...near, threshold: 1.5 }, coin("ETH", { asOfClose: 90 })).code,
    ).toBe("entry_predicate_false");
  });

  it("asks a yes or no question for trend and breakout", () => {
    const trend = { metric: "ema20AboveEma50", is: true };
    const breakout = { metric: "brokeRecentHigh", is: true };
    expect(open(trend, coin("ETH")).valid).toBe(true);
    expect(open({ ...trend, is: false }, coin("ETH"))).toMatchObject({
      code: "entry_predicate_false",
      reason: "ETH ema20AboveEma50=true, required false",
    });
    expect(open(breakout, coin("ETH")).code).toBe("entry_predicate_false");
    expect(open(breakout, coin("ETH", { brokeRecentHigh: true })).valid).toBe(
      true,
    );
  });

  it.each([
    ["no candles", coin("ETH", null)],
    ["a missing reading", coin("ETH", { ema50: null })],
    ["no range to measure in", coin("ETH", { atr14: 0 })],
    ["an unknown candle time", coin("ETH", {}, { indicatorContext: {} })],
    ["a candle that is still open", coin("ETH", {}, {}, -60)],
    ["a feed that is stuck", coin("ETH", {}, {}, HOUR + 901)],
    ["another coin only", coin("SOL")],
  ])("never passes on %s", (_, entry) => {
    expect(open({ ...near, threshold: 99 }, entry).code).toBe(
      "entry_predicate_evidence",
    );
  });

  it.each(["brokeRecentHigh", "brokeRecentLow"])(
    "requires a complete breakout window for either value of %s",
    (metric) => {
      for (const is of [true, false]) {
        const entry = coin(
          "ETH",
          { [metric]: is },
          {
            indicatorContext: {
              nominalIntervalSeconds: HOUR,
              asOf: new Date(Date.now() - (HOUR + 300) * 1000).toISOString(),
              breakoutWindowComplete: false,
            },
          },
        );
        expect(open({ metric, is }, entry).code).toBe(
          "entry_predicate_evidence",
        );
      }
    },
  );

  it("counts the latest candle until the next one is overdue, or for as long as the rule says", () => {
    const rule = { ...near, threshold: 99 };
    expect(open(rule, coin("ETH", {}, {}, HOUR + 890)).valid).toBe(true);
    const half = { ...rule, maxAgeSeconds: 1800 };
    expect(open(half, coin("ETH", {}, {}, 1790)).valid).toBe(true);
    expect(open(half, coin("ETH", {}, {}, 1801)).code).toBe(
      "entry_predicate_evidence",
    );
    // A longer limit never reaches back to an older candle.
    expect(
      open({ ...rule, maxAgeSeconds: 86400 }, coin("ETH", {}, {}, HOUR + 901))
        .code,
    ).toBe("entry_predicate_evidence");
  });

  it("reads the candles of a named coin", () => {
    const rules: EntryPredicate[] = [
      { side: "long", symbol: "btc", metric: "aboveEma20", is: true },
    ];
    expect(referenceNeedsCandles(rules, "BTC")).toBe(true);
    expect(referenceNeedsCandles([{ ...rule, symbol: "BTC" }], "BTC")).toBe(
      false,
    );
    const long = (references: unknown[]) =>
      checkEntryPredicates(
        { ...action, symbol: "ETH", side: "long" } as ProposedAction,
        agent(rules),
        seen([coin("ETH")], { references: references as never }),
      );
    expect(long([coin("BTC")]).valid).toBe(true);
    expect(long([coin("BTC", { aboveEma20: false })]).code).toBe(
      "entry_predicate_false",
    );
    expect(long([]).code).toBe("entry_predicate_evidence");
  });

  const pullback: EntryPredicate[] = [
    {
      side: "long",
      metric: "change7d",
      operator: "gte",
      threshold: 3,
      maxAgeSeconds: 1800,
    },
    { side: "long", metric: "ema20AboveEma50", is: true },
    { side: "long", metric: "rsi14", operator: "lte", threshold: 50 },
    {
      side: "long",
      metric: "ema50DistanceAtr",
      operator: "lte",
      threshold: 1.5,
    },
  ];
  const flag = (
    symbol: string,
    bias: SetupSignal["bias"],
    held?: "long",
  ): SetupSignal => ({
    symbol,
    kind: "uptrend",
    bias,
    strength: 0.7,
    note: "",
    ...(held ? { held } : {}),
  });

  it("flags the coins that meet the whole rule, calmest first, instead of the scan's flags on that side", () => {
    const spec = agent(pullback);
    const watch = [
      coin("SOL", {}, { change24h: -2.5 }),
      coin("ETH"),
      coin("XRP", { rsi14: 60 }),
      coin("BNB"),
    ];
    const kept = [flag("XRP", "short"), flag("BNB", "long", "long")];
    const flags = allowedSetups(
      [flag("SOL", "long"), flag("XRP", "long"), ...kept],
      spec,
      seen(watch, { openPositions: [{ symbol: "BNB" }] as never }),
    );
    expect(flags.map((f) => [f.symbol, f.kind, f.bias])).toEqual([
      ["ETH", "entry_rule", "long"],
      ["SOL", "entry_rule", "long"],
      ["XRP", "uptrend", "short"],
      ["BNB", "uptrend", "long"],
    ]);
    expect(flags[0].note).toBe(
      "every entry condition holds: change7d +4.00% · ema20 above ema50 · rsi14 45.0 · close 1.50 x atr14 from ema50",
    );
  });

  it("makes a rule of the sides that read the candle, within the agent's direction and venues", () => {
    const both = [
      ...pullback,
      { side: "short", metric: "brokeRecentLow", is: true } as EntryPredicate,
    ];
    expect(ruledSides(agent([rule]))).toEqual([]);
    expect(ruledSides(agent(pullback))).toEqual(["long"]);
    expect(fullyRuled(agent(pullback))).toBe(false);
    expect(ruledSides(agent(both))).toEqual(["long", "short"]);
    expect(fullyRuled(agent(both))).toBe(true);
    const shortOnly = agent(both, { direction: "short_only" });
    expect(ruledSides(shortOnly)).toEqual(["short"]);
    expect(fullyRuled(shortOnly)).toBe(true);
    expect(fullyRuled(agent(pullback, {}, ["spot"]))).toBe(true);
    // Without a coin side there is no rule to speak of, whatever the direction.
    const betsOnly = agent(both, { direction: "short_only" }, ["pm"]);
    expect(ruledSides(betsOnly)).toEqual([]);
    expect(fullyRuled(betsOnly)).toBe(false);
  });

  it("says the candle conditions in words", () => {
    expect(
      entryConditionText([
        ...pullback,
        { side: "short", metric: "ema20AboveEma50", is: false },
        { side: "short", symbol: "BTC", metric: "brokeRecentLow", is: true },
        {
          side: "short",
          metric: "ema20DistanceAtr",
          operator: "gte",
          threshold: 2,
        },
      ]),
    ).toBe(
      "long only when change7d >= 3% and ema20 above ema50 and rsi14 <= 50 and close within 1.5 x atr14 of ema50; " +
        "short only when ema20 at or below ema50 and BTC close at or below the low of the 20 candles before and close at least 2 x atr14 away from ema20",
    );
  });

  it("needs candles to be declared at load time", () => {
    const parsed = parseSkill(renderFolderOfOne("candles", "conservative"));
    (parsed.raw.risk as Record<string, unknown>).entryPredicates = pullback;
    expect(validateSkill(parsed).valid).toBe(true);
    parsed.raw.capabilities = [];
    expect(validateSkill(parsed).issues.map((issue) => issue.code)).toContain(
      "entry_predicate_indicators",
    );
  });
});
