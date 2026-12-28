// An agent's entry rule as conditions the runner checks (risk.entryPredicates).
//
// A rule written only in prose is judged by the model, and small models misread
// plain numbers in both directions. Within an hour of the hourly house rules
// going live (2026-12-27) one agent skipped four complete breakouts and another
// wanted a pullback at RSI 60 where its rule said 50 or lower. Written as
// conditions, the runner checks every number itself, flags each coin that meets
// all of them, so the model is asked about complete setups only, and refuses an
// entry that misses one.
//
// Candle conditions read the fields the agent sees in watch[].indicators, so a
// flag, the prompt and the check at order time can never disagree.

import { baseSymbol } from "./setups.js";
import type { IndicatorSet } from "./indicators.js";
import type {
  AgentSpec,
  Observation,
  ProposedAction,
  ReferenceCoin,
  SetupSignal,
  ValidationResult,
  WatchEntry,
} from "./types.js";
import { fail, ok } from "./types.js";

type Side = "long" | "short";

interface ConditionBase {
  // Long includes spot buys. PM entries and risk-reducing actions are outside
  // this crypto policy; the existing financial controls still apply.
  side: Side;
  // Measured on this coin instead of the one being traded: "BTC" makes "longs
  // only while Bitcoin's week is up" executable. The agent need not watch it.
  symbol?: string;
}

/** A price change of the coin. */
export interface ChangeCondition extends ConditionBase {
  metric: "change1h" | "change24h" | "change7d";
  operator: "gte" | "lte";
  threshold: number; // percentage points (2 means 2%)
  maxAgeSeconds: number;
}

/** A number read from the last closed candle (data.indicatorRange). */
export interface CandleNumberCondition extends ConditionBase {
  // The two distances are how far the close is from the average, on either
  // side of it, in units of atr14.
  metric: "rsi14" | "ema20DistanceAtr" | "ema50DistanceAtr";
  operator: "gte" | "lte";
  threshold: number;
  // Counted from the candle's close. Absent = as long as it is the latest one.
  maxAgeSeconds?: number;
}

/** A yes or no read from the last closed candle, under the indicator's name. */
export interface CandleStateCondition extends ConditionBase {
  metric:
    "aboveEma20" | "ema20AboveEma50" | "brokeRecentHigh" | "brokeRecentLow";
  is: boolean;
  maxAgeSeconds?: number;
}

export type CandleCondition = CandleNumberCondition | CandleStateCondition;
export type EntryPredicate = ChangeCondition | CandleCondition;

const CHANGES: readonly string[] = ["change1h", "change24h", "change7d"];
const CANDLE_NUMBERS: readonly string[] = [
  "rsi14",
  "ema20DistanceAtr",
  "ema50DistanceAtr",
];
const CANDLE_STATES: readonly string[] = [
  "aboveEma20",
  "ema20AboveEma50",
  "brokeRecentHigh",
  "brokeRecentLow",
];
const SYMBOL = /^[A-Za-z0-9._-]{1,30}$/;
const same = (a: string, b: string): boolean =>
  a.toUpperCase() === b.toUpperCase();
const finite = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);

const isState = (rule: EntryPredicate): rule is CandleStateCondition =>
  CANDLE_STATES.includes(rule.metric);
/** Read from candles, so the agent needs the `indicators` capability. */
export const isCandleCondition = (
  rule: EntryPredicate,
): rule is CandleCondition => !CHANGES.includes(rule.metric);

function validCondition(item: unknown): boolean {
  if (!item || typeof item !== "object" || Array.isArray(item)) return false;
  const p = item as Record<string, unknown>;
  const { metric } = p;
  if (typeof metric !== "string") return false;
  const state = CANDLE_STATES.includes(metric);
  const candle = state || CANDLE_NUMBERS.includes(metric);
  if (!candle && !CHANGES.includes(metric)) return false;
  const keys = [
    "side",
    "symbol",
    "metric",
    "maxAgeSeconds",
    ...(state ? ["is"] : ["operator", "threshold"]),
  ];
  if (Object.keys(p).some((key) => !keys.includes(key))) return false;
  if (p.side !== "long" && p.side !== "short") return false;
  if (
    p.symbol !== undefined &&
    !(typeof p.symbol === "string" && SYMBOL.test(p.symbol))
  )
    return false;
  // A price change has to say how old it may be. A candle reading always comes
  // from the latest closed candle; its age limit is optional.
  if (
    !(candle && p.maxAgeSeconds === undefined) &&
    !(finite(p.maxAgeSeconds) && p.maxAgeSeconds > 0)
  )
    return false;
  if (state) return typeof p.is === "boolean";
  if (p.operator !== "gte" && p.operator !== "lte") return false;
  if (!finite(p.threshold)) return false;
  if (metric === "rsi14") return p.threshold >= 0 && p.threshold <= 100;
  return !candle || p.threshold >= 0;
}

export function entryPredicateIssues(value: unknown): ValidationResult[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 16)
    return [
      fail(
        "entry_predicate_config",
        "risk.entryPredicates must contain 1–16 conditions",
      ),
    ];
  return [...value.entries()]
    .filter(([, item]) => !validCondition(item))
    .map(([i]) =>
      fail(
        "entry_predicate_config",
        `risk.entryPredicates[${i}] has an invalid condition`,
      ),
    );
}

const rulesOf = (spec: AgentSpec): readonly EntryPredicate[] => {
  const rules = spec.risk.entryPredicates;
  return rules === undefined || entryPredicateIssues(rules).length ? [] : rules;
};

/** What a yes/no condition says about the chart, for both answers. */
const STATE_WORDS: Record<
  CandleStateCondition["metric"],
  readonly [yes: string, no: string]
> = {
  aboveEma20: ["close above ema20", "close at or below ema20"],
  ema20AboveEma50: ["ema20 above ema50", "ema20 at or below ema50"],
  brokeRecentHigh: [
    "close at or above the high of the 20 candles before",
    "close below the high of the 20 candles before",
  ],
  brokeRecentLow: [
    "close at or below the low of the 20 candles before",
    "close above the low of the 20 candles before",
  ],
};
const averageOf = (metric: string): string =>
  metric === "ema20DistanceAtr" ? "ema20" : "ema50";

function conditionWords(rule: EntryPredicate): string {
  const coin = rule.symbol ? `${rule.symbol.toUpperCase()} ` : "";
  if (isState(rule)) return coin + STATE_WORDS[rule.metric][rule.is ? 0 : 1];
  const sign = rule.operator === "gte" ? ">=" : "<=";
  if (!isCandleCondition(rule))
    return `${coin}${rule.metric} ${sign} ${rule.threshold}%`;
  if (rule.metric === "rsi14") return `${coin}rsi14 ${sign} ${rule.threshold}`;
  const distance = `${rule.threshold} x atr14`;
  const average = averageOf(rule.metric);
  return rule.operator === "gte"
    ? `${coin}close at least ${distance} away from ${average}`
    : `${coin}close within ${distance} of ${average}`;
}

/** The conditions in words, for the prompt: one clause per side. */
export function entryConditionText(rules: readonly EntryPredicate[]): string {
  return (["long", "short"] as const)
    .flatMap((side) => {
      const parts = rules
        .filter((rule) => rule.side === side)
        .map(conditionWords);
      return parts.length ? [`${side} only when ${parts.join(" and ")}`] : [];
    })
    .join("; ");
}

/** Coins the conditions measure that this observation does not watch. */
export function referenceSymbols(
  rules: unknown,
  watch: readonly WatchEntry[],
): string[] {
  if (rules === undefined || entryPredicateIssues(rules).length) return [];
  const named = (rules as EntryPredicate[]).flatMap((rule) =>
    rule.symbol ? [rule.symbol.toUpperCase()] : [],
  );
  return [...new Set(named)].filter(
    (symbol) => !watch.some((entry) => same(entry.symbol, symbol)),
  );
}

/** The readings a condition needs of a coin that is not up for a trade. */
export const asReference = ({
  symbol,
  coinId,
  change1h,
  change24h,
  change7d,
  freshness,
  indicators,
  indicatorContext,
}: WatchEntry): ReferenceCoin => ({
  symbol,
  coinId,
  change1h,
  change24h,
  change7d,
  freshness,
  indicators,
  indicatorContext,
});

/** Whether a condition reads candles of this named coin. */
export const referenceNeedsCandles = (
  rules: readonly EntryPredicate[] | undefined,
  symbol: string,
): boolean =>
  rules?.some(
    (rule) =>
      rule.symbol !== undefined &&
      same(rule.symbol, symbol) &&
      isCandleCondition(rule),
  ) === true;

/** Whether a condition reads a break of the 20 candles before the last one. */
const readsBreak = (rule: EntryPredicate): boolean =>
  rule.metric === "brokeRecentHigh" || rule.metric === "brokeRecentLow";
export const rulesReadBreaks = (
  rules: readonly EntryPredicate[] | undefined,
): boolean => rules?.some(readsBreak) === true;

type Measured = Pick<
  WatchEntry,
  "change1h" | "change24h" | "change7d" | "indicators"
>;

/** What the condition measures; undefined = no evidence. */
function measure(
  rule: EntryPredicate,
  entry: Measured | undefined,
): number | boolean | undefined {
  if (!isCandleCondition(rule)) return entry?.[rule.metric];
  const read = entry?.indicators;
  if (!read) return undefined;
  if (isState(rule)) return read[rule.metric] ?? undefined;
  if (rule.metric === "rsi14") return read.rsi14 ?? undefined;
  return distanceInAtr(
    read,
    rule.metric === "ema20DistanceAtr" ? read.ema20 : read.ema50,
  );
}

function distanceInAtr(
  read: IndicatorSet,
  average: number | null,
): number | undefined {
  // Without a range there is no unit to measure in: never a match.
  if (average === null || !finite(read.atr14) || read.atr14 <= 0)
    return undefined;
  return Math.abs(read.asOfClose - average) / read.atr14;
}

/** Seconds since the coin's last closed candle closed, and how long it counts. */
function candleClock(
  entry: Pick<WatchEntry, "indicatorContext"> | undefined,
  now: number,
): { age: number; latest: number } | undefined {
  const context = entry?.indicatorContext;
  const start = Date.parse(context?.asOf ?? "");
  const length = context?.nominalIntervalSeconds;
  if (!Number.isFinite(start) || !finite(length) || length <= 0)
    return undefined;
  return {
    age: (now - start) / 1000 - length,
    // The next candle reaches the API minutes after its close. Until it is
    // clearly overdue this one is the latest; after that the feed is stuck.
    latest: length + Math.max(600, length / 4),
  };
}

function isFresh(
  rule: EntryPredicate,
  entry: WatchEntry | ReferenceCoin | undefined,
  observedAt: number,
): boolean {
  // Time since the observation counts too, so that a long model call cannot
  // freeze the freshness clock.
  if (!Number.isFinite(observedAt)) return false;
  const now = Math.max(Date.now(), observedAt);
  if (isCandleCondition(rule)) {
    // With a candle missing, the last 20 reach further back than the rule means.
    if (
      readsBreak(rule) &&
      entry?.indicatorContext?.breakoutWindowComplete !== true
    )
      return false;
    const clock = candleClock(entry, now);
    return (
      clock !== undefined &&
      clock.age >= 0 &&
      clock.age <= Math.min(clock.latest, rule.maxAgeSeconds ?? Infinity)
    );
  }
  const age = entry?.freshness?.ageSeconds;
  return (
    entry?.freshness?.status === "fresh" &&
    finite(age) &&
    age >= 0 &&
    age + (now - observedAt) / 1000 <= rule.maxAgeSeconds
  );
}

/** One condition against the evidence; `value` is what was measured. */
function judge(
  rule: EntryPredicate,
  symbol: string,
  observation: Observation,
): ValidationResult & { value?: number | boolean } {
  const measured = rule.symbol?.toUpperCase() ?? symbol;
  const entry = [...observation.watch, ...(observation.references ?? [])].find(
    (item) => same(item.symbol, measured),
  );
  const value = measure(rule, entry);
  // Missing evidence never becomes a passing condition.
  if (
    // /resolve also searches names. A named Bitcoin rule needs Bitcoin
    // itself (UCID 1), even when a different asset was labelled BTC.
    (rule.symbol?.toUpperCase() === "BTC" && entry?.coinId !== "1") ||
    !isFresh(rule, entry, Date.parse(observation.asOf)) ||
    !(isState(rule) ? typeof value === "boolean" : finite(value))
  )
    return fail(
      "entry_predicate_evidence",
      `fresh ${rule.metric} evidence required for ${measured}`,
    );
  if (isState(rule))
    return value === rule.is
      ? { ...ok(), value }
      : fail(
          "entry_predicate_false",
          `${measured} ${rule.metric}=${value}, required ${rule.is}`,
        );
  const n = value as number;
  if (rule.operator === "gte" ? n >= rule.threshold : n <= rule.threshold)
    return { ...ok(), value };
  return fail(
    "entry_predicate_false",
    `${measured} ${rule.metric}=${isCandleCondition(rule) ? Number(n.toFixed(2)) : n} does not satisfy ${rule.operator} ${rule.threshold}`,
  );
}

/** Whether every condition for this side of this coin passes right now. */
function checkSide(
  rules: readonly EntryPredicate[],
  side: Side,
  symbol: string,
  observation: Observation,
): ValidationResult {
  for (const rule of rules) {
    if (rule.side !== side) continue;
    const result = judge(rule, symbol, observation);
    if (!result.valid) return result;
  }
  return ok();
}

/** The reading behind a condition that holds, for the flag and the prompt. */
function measuredWords(
  rule: EntryPredicate,
  value: number | boolean | undefined,
): string {
  if (typeof value !== "number") return conditionWords(rule);
  const coin = rule.symbol ? `${rule.symbol.toUpperCase()} ` : "";
  if (!isCandleCondition(rule))
    return `${coin}${rule.metric} ${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
  if (rule.metric === "rsi14") return `${coin}rsi14 ${value.toFixed(1)}`;
  return `${coin}close ${value.toFixed(2)} x atr14 from ${averageOf(rule.metric)}`;
}

/**
 * The sides whose conditions include the candle. There the list is the agent's
 * whole entry rule, and a coin that meets all of it is a complete setup. Price
 * changes alone stay a filter on the flags of the setup scan, as before.
 */
export function ruledSides(spec: AgentSpec): Side[] {
  const rules = rulesOf(spec);
  const trades = (side: Side): boolean =>
    side === "long"
      ? spec.risk.direction !== "short_only" &&
        (spec.venues.includes("futures") || spec.venues.includes("spot"))
      : spec.risk.direction !== "long_only" && spec.venues.includes("futures");
  return (["long", "short"] as const).filter(
    (side) =>
      trades(side) &&
      rules.some((rule) => rule.side === side && isCandleCondition(rule)),
  );
}

/** No coin can be opened in any direction without meeting the whole rule. */
export const fullyRuled = (spec: AgentSpec): boolean => {
  const sides = ruledSides(spec);
  return (
    sides.length > 0 &&
    (sides.includes("long") || spec.risk.direction === "short_only") &&
    (sides.includes("short") ||
      spec.risk.direction === "long_only" ||
      !spec.venues.includes("futures"))
  );
};

/** Every watched coin that meets the whole rule of a side and may be opened, calmest first. */
function completeSetups(
  spec: AgentSpec,
  sides: readonly Side[],
  observation: Observation,
): SetupSignal[] {
  const rules = rulesOf(spec);
  const held = new Set(
    (observation.openPositions ?? []).map((p) => baseSymbol(p.symbol)),
  );
  const blocked = (spec.risk.blocklist ?? []).map((s) => s.toUpperCase());
  const move = (w: WatchEntry): number => Math.abs(w.change24h ?? 1e9);
  return observation.watch
    .filter(
      (w) =>
        !held.has(baseSymbol(w.symbol)) &&
        !blocked.includes(w.symbol.toUpperCase()),
    )
    .sort((a, b) => move(a) - move(b))
    .flatMap((w) =>
      sides.flatMap((side): SetupSignal[] => {
        const read = rules
          .filter((rule) => rule.side === side)
          .map((rule) => ({ rule, ...judge(rule, w.symbol, observation) }));
        if (read.some((r) => !r.valid)) return [];
        return [
          {
            symbol: w.symbol,
            kind: "entry_rule",
            bias: side,
            strength: 0.9,
            note: `every entry condition holds: ${read.map((r) => measuredWords(r.rule, r.value)).join(" · ")}`,
          },
        ];
      }),
    );
}

/**
 * The flags the agent can act on. One whose side its own conditions forbid right
 * now is left out, so it neither wakes the model nor pushes it toward an entry
 * the runner would refuse. Where the conditions include the candle, the complete
 * setups take the place of the scan's own flags. A coin it holds keeps its flag.
 */
export function allowedSetups(
  setups: SetupSignal[],
  spec: AgentSpec,
  observation: Observation,
): SetupSignal[] {
  const rules = rulesOf(spec);
  if (rules.length === 0) return setups;
  const ruled = ruledSides(spec);
  const kept = setups.filter((setup) => {
    if (setup.held !== undefined) return true;
    const side = setup.bias.endsWith("long") ? "long" : "short";
    return (
      !ruled.includes(side) &&
      checkSide(rules, side, setup.symbol, observation).valid
    );
  });
  return ruled.length
    ? [...completeSetups(spec, ruled, observation), ...kept]
    : kept;
}

export function checkEntryPredicates(
  action: ProposedAction,
  spec: AgentSpec,
  observation: Observation,
): ValidationResult {
  const rules = spec.risk.entryPredicates;
  if (rules === undefined) return ok();
  if (
    action.type !== "futures_open" &&
    !(action.type === "spot_order" && action.side === "buy")
  )
    return ok();
  const invalid = entryPredicateIssues(rules);
  if (invalid.length) return invalid[0];
  const side = action.type === "futures_open" ? action.side : "long";
  return checkSide(rules, side, action.symbol, observation);
}
