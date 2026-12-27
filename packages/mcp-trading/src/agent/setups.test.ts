import { describe, it, expect } from "vitest";
import { scanSetups, type SetupNoteOptions } from "./setups.js";
import { DEFAULT_SIGNAL_THRESHOLDS } from "./signals.js";
import { WatchEntry } from "./types.js";
import { IndicatorSet } from "./indicators.js";

function ind(partial: Partial<IndicatorSet>): IndicatorSet {
  return {
    asOfClose: 100,
    rsi14: 50,
    ema20: 100,
    ema50: 100,
    atr14: 2,
    bollinger: null,
    recent20: null,
    aboveEma20: null,
    ema20AboveEma50: null,
    brokeRecentHigh: null,
    brokeRecentLow: null,
    ...partial,
  };
}

function entry(
  symbol: string,
  change24h: number,
  i: Partial<IndicatorSet>,
): WatchEntry {
  return {
    symbol,
    coinId: symbol.toLowerCase(),
    change24h,
    indicators: ind(i),
  };
}

describe("signals.pullbackAtr (opt-in pullback flag)", () => {
  const t = { ...DEFAULT_SIGNAL_THRESHOLDS, pullbackAtr: 1 };
  // Trend stack up, price under EMA20 and half an ATR above EMA50.
  const back = entry("BTC", -0.4, {
    asOfClose: 101,
    ema20: 103,
    ema50: 100,
    aboveEma20: false,
    ema20AboveEma50: true,
    rsi14: 44,
  });

  it("flags a trend that came back to EMA50, in the trend's direction", () => {
    expect(scanSetups([back])).toEqual([]);
    const out = scanSetups([back], [], t);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      symbol: "BTC",
      kind: "uptrend",
      bias: "long",
      strength: 0.6,
    });
    expect(out[0]!.note).toContain(
      "EMA20 above EMA50, price back within 1 x ATR of EMA50 (pullback)",
    );
    const mirror = { ...back.indicators!, ema20: 97, ema20AboveEma50: false };
    expect(
      scanSetups(
        [{ ...back, indicators: { ...mirror, asOfClose: 99 } }],
        [],
        t,
      ),
    ).toMatchObject([{ kind: "downtrend", bias: "short" }]);
  });

  it("stays silent further away, and never doubles the trend flag", () => {
    const at = (asOfClose: number, more: Partial<IndicatorSet> = {}) =>
      scanSetups(
        [
          {
            ...back,
            change24h: 3,
            indicators: { ...back.indicators!, asOfClose, ...more },
          },
        ],
        [],
        t,
      );
    expect(at(101, { aboveEma20: true }).map((s) => s.kind)).toEqual([
      "uptrend",
    ]);
    expect(
      scanSetups(
        [{ ...back, indicators: { ...back.indicators!, asOfClose: 102.1 } }],
        [],
        t,
      ),
    ).toEqual([]);
  });
});

describe("the note on a held coin", () => {
  const up = entry("ETH", 3, { aboveEma20: true, ema20AboveEma50: true });
  const held = (unrealizedPnlMusd: number, opts?: SetupNoteOptions) =>
    scanSetups(
      [up],
      [{ symbol: "ETH", side: "long", unrealizedPnlMusd } as never],
      undefined,
      opts,
    )[0]!.note;

  it("points at the strategy's own exit rules instead of a trailing stop", () => {
    expect(held(40)).toContain(
      "[HELD long, +40mUSD WINNER: apply your exit rules; you cannot add to it, do NOT re-open]",
    );
    expect(held(-40)).toContain(
      "[HELD long, -40mUSD loser: apply your exit rules; do NOT average down or re-open]",
    );
  });

  it("keeps the old words for agents on the first prompt", () => {
    expect(held(40, { promptV1: true })).toContain("else trail the stop");
    expect(held(-40, { promptV1: true })).toContain("loser — trail or cut;");
  });
});

describe("scanSetups", () => {
  it("flags a clean downtrend (mid RSI) as a single short", () => {
    const out = scanSetups([
      entry("ETH", -3.6, {
        aboveEma20: false,
        ema20AboveEma50: false,
        rsi14: 48,
      }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]!.kind).toBe("downtrend");
    expect(out[0]!.bias).toBe("short");
  });

  it("emits BOTH a short and a contrarian fade-long for a downtrend that is also oversold", () => {
    const out = scanSetups([
      entry("ETH", -3.6, {
        aboveEma20: false,
        ema20AboveEma50: false,
        rsi14: 34,
      }),
    ]);
    expect(out).toHaveLength(2);
    // strongest first = the trend short
    expect(out[0]!.bias).toBe("short");
    // contrarian gets the fade
    const fade = out.find((s) => s.bias === "fade-long");
    expect(fade).toBeTruthy();
    expect(fade!.note).toContain("counter-trend fade");
  });

  it("flags a breakout as a long with high strength", () => {
    const out = scanSetups([
      entry("SOL", 5, {
        aboveEma20: true,
        ema20AboveEma50: true,
        brokeRecentHigh: true,
        rsi14: 62,
      }),
    ]);
    expect(out[0]!.kind).toBe("breakout");
    expect(out[0]!.bias).toBe("long");
    expect(out[0]!.strength).toBeGreaterThanOrEqual(0.8);
  });

  it("flags an oversold-but-flat coin as a fade-long", () => {
    const out = scanSetups([
      entry("ADA", -0.3, {
        rsi14: 30,
        aboveEma20: null,
        ema20AboveEma50: null,
      }),
    ]);
    expect(out[0]!.kind).toBe("stretched");
    expect(out[0]!.bias).toBe("fade-long");
  });

  it("does NOT flag a genuinely flat, mid-RSI coin", () => {
    const out = scanSetups([
      entry("XRP", 0.2, { rsi14: 51, aboveEma20: null, ema20AboveEma50: null }),
    ]);
    expect(out).toHaveLength(0);
  });

  it("skips entries with no indicators", () => {
    expect(
      scanSetups([{ symbol: "BTC", coinId: "btc", change24h: -3 }]),
    ).toHaveLength(0);
  });

  it("tags setups as held when a position is already open on that symbol", () => {
    const out = scanSetups(
      [
        entry("BTC", -3.0, {
          aboveEma20: false,
          ema20AboveEma50: false,
          rsi14: 48,
        }),
      ],
      [{ venue: "futures", id: 1, symbol: "BTC-PERP", side: "short" }],
    );
    expect(out[0]!.held).toBe("short");
  });

  it("tells an agent what it may do with a winner under its own rules", () => {
    const watch = [
      entry("BTC", 3, { aboveEma20: true, ema20AboveEma50: true }),
    ];
    const held = [
      {
        venue: "futures" as const,
        id: 1,
        symbol: "BTC",
        side: "long",
        unrealizedPnlMusd: 12,
      },
    ];
    const note = (opts?: SetupNoteOptions) =>
      scanSetups(watch, held, undefined, opts)[0]!.note;
    expect(note({ canAdd: true })).toContain(
      "ADD only if you have free margin",
    );
    for (const opts of [undefined, { canAdd: false }]) {
      expect(note(opts)).toContain("you cannot add to it");
      expect(note(opts)).not.toContain("ADD");
    }
  });

  // Strategies set their own stop, often several times wider than 1.5 x ATR.
  it("states the ATR without suggesting a stop distance", () => {
    const watch = [entry("ETH", 0, { rsi14: 25 })];
    expect(scanSetups(watch)[0]!.note).toMatch(/ATR 2\.0%(?! \(stop)/);
    expect(
      scanSetups(watch, [], undefined, { promptV1: true })[0]!.note,
    ).toContain("ATR 2.0% (stop ~1.5xATR)");
  });

  it("leaves held undefined when no position matches the symbol", () => {
    const out = scanSetups(
      [
        entry("ETH", -3.0, {
          aboveEma20: false,
          ema20AboveEma50: false,
          rsi14: 48,
        }),
      ],
      [{ venue: "futures", id: 1, symbol: "BTC-PERP", side: "short" }],
    );
    expect(out[0]!.held).toBeUndefined();
  });

  it("sorts strongest-first across the watchlist", () => {
    const out = scanSetups([
      entry("ADA", -0.3, { rsi14: 30 }), // stretched ~0.55
      entry("SOL", 5, {
        aboveEma20: true,
        ema20AboveEma50: true,
        brokeRecentHigh: true,
      }), // breakout 0.8
    ]);
    expect(out[0]!.symbol).toBe("SOL");
    expect(out[0]!.strength).toBeGreaterThan(out[1]!.strength);
  });
});
