import type {
  AgentSpec,
  Observation,
  ProposedAction,
  SetupSignal,
  ValidationResult,
  WatchEntry,
} from "./types.js";
import { fail, ok } from "./types.js";

export interface EntryPredicate {
  // Long includes spot buys. PM entries and risk-reducing actions are outside
  // this crypto-return policy; the existing financial controls still apply.
  side: "long" | "short";
  // Measured on this coin instead of the one being traded: "BTC" makes "longs
  // only while Bitcoin's week is up" executable. The agent need not watch it.
  symbol?: string;
  metric: "change1h" | "change24h" | "change7d";
  operator: "gte" | "lte";
  threshold: number; // percentage points (2 means 2%)
  maxAgeSeconds: number;
}

const METRICS = ["change1h", "change24h", "change7d"];
const SYMBOL = /^[A-Za-z0-9._-]{1,30}$/;
const same = (a: string, b: string): boolean =>
  a.toUpperCase() === b.toUpperCase();

export function entryPredicateIssues(value: unknown): ValidationResult[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 16)
    return [
      fail(
        "entry_predicate_config",
        "risk.entryPredicates must contain 1–16 conditions",
      ),
    ];
  const keys = [
    "side",
    "symbol",
    "metric",
    "operator",
    "threshold",
    "maxAgeSeconds",
  ];
  const issues: ValidationResult[] = [];
  for (const [i, item] of value.entries()) {
    const p = item as EntryPredicate;
    if (
      !p ||
      typeof p !== "object" ||
      Array.isArray(p) ||
      Object.keys(p).some((key) => !keys.includes(key)) ||
      !["long", "short"].includes(p.side) ||
      (p.symbol !== undefined &&
        !(typeof p.symbol === "string" && SYMBOL.test(p.symbol))) ||
      !METRICS.includes(p.metric) ||
      !["gte", "lte"].includes(p.operator) ||
      typeof p.threshold !== "number" ||
      !Number.isFinite(p.threshold) ||
      typeof p.maxAgeSeconds !== "number" ||
      !Number.isFinite(p.maxAgeSeconds) ||
      p.maxAgeSeconds <= 0
    ) {
      issues.push(
        fail(
          "entry_predicate_config",
          `risk.entryPredicates[${i}] has an invalid condition`,
        ),
      );
    }
  }
  return issues;
}

/** The conditions in words, for the prompt: one clause per side. */
export function entryConditionText(rules: readonly EntryPredicate[]): string {
  return (["long", "short"] as const)
    .flatMap((side) => {
      const parts = rules
        .filter((rule) => rule.side === side)
        .map(
          (rule) =>
            `${rule.symbol ? `${rule.symbol.toUpperCase()} ` : ""}${rule.metric} ${rule.operator === "gte" ? ">=" : "<="} ${rule.threshold}%`,
        );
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

/** Whether every condition for this side of this coin passes right now. */
function checkSide(
  rules: readonly EntryPredicate[],
  side: EntryPredicate["side"],
  symbol: string,
  observation: Observation,
): ValidationResult {
  const observedAt = Date.parse(observation.asOf);
  for (const rule of rules) {
    if (rule.side !== side) continue;
    const measured = rule.symbol?.toUpperCase() ?? symbol;
    const entry = [
      ...observation.watch,
      ...(observation.references ?? []),
    ].find((item) => same(item.symbol, measured));
    const age = entry?.freshness?.ageSeconds;
    const value = entry?.[rule.metric];
    // Missing evidence never becomes a passing predicate. Include time since
    // observation so a long model call cannot freeze the freshness clock.
    if (
      // /resolve also searches names. A named Bitcoin rule needs Bitcoin
      // itself (UCID 1), even when a different asset was labelled BTC.
      (rule.symbol?.toUpperCase() === "BTC" && entry?.coinId !== "1") ||
      entry?.freshness?.status !== "fresh" ||
      typeof age !== "number" ||
      !Number.isFinite(age) ||
      age < 0 ||
      !Number.isFinite(observedAt) ||
      age + Math.max(0, (Date.now() - observedAt) / 1000) >
        rule.maxAgeSeconds ||
      typeof value !== "number" ||
      !Number.isFinite(value)
    ) {
      return fail(
        "entry_predicate_evidence",
        `fresh ${rule.metric} evidence required for ${measured}`,
      );
    }
    if (
      !(rule.operator === "gte"
        ? value >= rule.threshold
        : value <= rule.threshold)
    ) {
      return fail(
        "entry_predicate_false",
        `${measured} ${rule.metric}=${value} does not satisfy ${rule.operator} ${rule.threshold}`,
      );
    }
  }
  return ok();
}

/**
 * The flags the agent can act on. One whose side its own conditions forbid right
 * now is left out, so it neither wakes the model nor pushes it toward an entry
 * the runner would refuse. A coin it holds keeps its flag.
 */
export function allowedSetups(
  setups: SetupSignal[],
  spec: AgentSpec,
  observation: Observation,
): SetupSignal[] {
  const rules = spec.risk.entryPredicates;
  if (rules === undefined || entryPredicateIssues(rules).length) return setups;
  return setups.filter(
    (setup) =>
      setup.held !== undefined ||
      checkSide(
        rules,
        setup.bias.endsWith("long") ? "long" : "short",
        setup.symbol,
        observation,
      ).valid,
  );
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
