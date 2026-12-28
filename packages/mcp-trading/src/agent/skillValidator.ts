import {
  ParsedSkill,
  ValidationResult,
  fail,
  VENUES,
  PROVIDERS,
  SPEC_VERSION,
  ProviderName,
  OBJECTIVE_PRIMARIES,
  ALLOWED_CAPABILITIES,
} from "./types.js";
import { universeIssues } from "./universe.js";
import { parseCadenceMs, scanForSecrets } from "./util.js";
import { signalIssues } from "./signals.js";
import {
  type EntryPredicate,
  entryPredicateIssues,
  isCandleCondition,
} from "./entryPredicates.js";

// Fail-closed skill validator. Unlike the per-decision gate (first-failure),
// this collects ALL issues so the author can fix the skill in one pass.
//
// Modes:
//   "self-host"  — model REQUIRED (no hosted free-tier locally); the policy
//                  blocks (limits/abstention/sync/killSwitch) are optional and
//                  fall back to safe defaults.
//   "hosted"     — model MAY be omitted (host supplies a free-tier model); the
//                  policy blocks MUST be present and explicit.

export type SkillValidationMode = "self-host" | "hosted";

export interface SkillValidation {
  valid: boolean;
  issues: ValidationResult[];
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isPosNum = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v > 0;
// maxTradesPerDay accepts 0 as the explicit "unlimited daily trades" sentinel.
const isNonNegNum = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0;

// Shared by skill loading and the runtime: persisted specs can bypass the
// loader, so a present malformed policy must never become permissive NaN math.
export function validateCapitalSizingPolicy(
  value: unknown,
): ValidationResult[] {
  const issues: ValidationResult[] = [];
  const add = (code: string, reason: string) => issues.push(fail(code, reason));
  const p = value;
  if (!isObj(p)) {
    add("skill_capital_sizing", "capitalSizing must be an object");
    return issues;
  }
  const percentKeys = [
    "futuresRiskPct",
    "pmMaxLossPct",
    "perTicketCapitalPct",
    "totalCapitalPct",
  ] as const;
  const allowedKeys = new Set<string>([
    "version",
    ...percentKeys,
    "cashReservePct",
    "minRewardRisk",
    "highConviction",
  ]);
  for (const key of Object.keys(p)) {
    if (!allowedKeys.has(key))
      add(
        "skill_capital_sizing_unknown_key",
        `unknown capitalSizing key "${key}"`,
      );
  }
  if (p.version !== "equity_fraction_v1") {
    add(
      "skill_capital_sizing_version",
      'capitalSizing.version must be "equity_fraction_v1"',
    );
  }
  for (const key of percentKeys) {
    if (!isPosNum(p[key]) || (p[key] as number) > 100) {
      add(
        "skill_capital_sizing_percent",
        `capitalSizing.${key} must be a finite number in (0, 100]`,
      );
    }
  }
  if (!isNonNegNum(p.cashReservePct) || p.cashReservePct >= 100) {
    add(
      "skill_capital_sizing_reserve",
      "capitalSizing.cashReservePct must be a finite number in [0, 100)",
    );
  }
  if (!isPosNum(p.minRewardRisk) || p.minRewardRisk < 1) {
    add(
      "skill_capital_sizing_reward_risk",
      "capitalSizing.minRewardRisk must be a finite number >= 1",
    );
  }
  if (
    isPosNum(p.perTicketCapitalPct) &&
    isPosNum(p.totalCapitalPct) &&
    p.perTicketCapitalPct > p.totalCapitalPct
  ) {
    add(
      "skill_capital_sizing_ticket_cap",
      "capitalSizing.perTicketCapitalPct cannot exceed totalCapitalPct",
    );
  }
  if (
    isPosNum(p.totalCapitalPct) &&
    isNonNegNum(p.cashReservePct) &&
    p.totalCapitalPct + p.cashReservePct > 100
  ) {
    add(
      "skill_capital_sizing_total_reserve",
      "capitalSizing.totalCapitalPct + cashReservePct cannot exceed 100",
    );
  }
  if (p.highConviction !== undefined) {
    const hc = p.highConviction;
    if (!isObj(hc)) {
      add(
        "skill_capital_sizing_high_conviction",
        "capitalSizing.highConviction must be an object",
      );
    } else {
      for (const key of Object.keys(hc)) {
        if (
          !["minConfidence", "perTicketCapitalPct", "futuresRiskPct"].includes(
            key,
          )
        )
          add(
            "skill_capital_sizing_unknown_key",
            `unknown capitalSizing.highConviction key "${key}"`,
          );
      }
      if (!isPosNum(hc.minConfidence) || hc.minConfidence > 1)
        add(
          "skill_capital_sizing_high_conviction",
          "capitalSizing.highConviction.minConfidence must be a finite number in (0, 1]",
        );
      for (const key of ["perTicketCapitalPct", "futuresRiskPct"] as const) {
        if (!isPosNum(hc[key]) || (hc[key] as number) > 100)
          add(
            "skill_capital_sizing_percent",
            `capitalSizing.highConviction.${key} must be a finite number in (0, 100]`,
          );
      }
      if (
        isPosNum(hc.perTicketCapitalPct) &&
        isPosNum(p.totalCapitalPct) &&
        hc.perTicketCapitalPct > p.totalCapitalPct
      )
        add(
          "skill_capital_sizing_ticket_cap",
          "capitalSizing.highConviction.perTicketCapitalPct cannot exceed totalCapitalPct",
        );
    }
  }
  return issues;
}

export function validateSkill(
  parsed: ParsedSkill,
  mode: SkillValidationMode = "self-host",
): SkillValidation {
  const raw = parsed.raw;
  const issues: ValidationResult[] = [];
  const add = (code: string, reason: string) => issues.push(fail(code, reason));

  // Secrets must NEVER live in a committable skill file.
  for (const finding of scanForSecrets(raw)) add("skill_secret", finding);

  // Identity
  if (typeof raw.name !== "string" || !raw.name.trim())
    add("skill_name", "name is required (string)");
  if (typeof raw.description !== "string" || !raw.description.trim())
    add("skill_description", "description is required (string)");
  if (raw.spec !== SPEC_VERSION)
    add("skill_spec_version", `spec must be "${SPEC_VERSION}"`);

  // Trigger
  if (!isObj(raw.trigger)) {
    add("skill_trigger", "trigger block is required");
  } else if (parseCadenceMs(raw.trigger.cadence) === null) {
    add(
      "skill_cadence",
      `trigger.cadence must look like "15m" / "1h" / "4h" (got ${JSON.stringify(raw.trigger.cadence)})`,
    );
  }

  const oncePerCandle = isObj(raw.triggerPolicy)
    ? raw.triggerPolicy.oncePerCandle
    : undefined;
  if (oncePerCandle !== undefined && typeof oncePerCandle !== "boolean")
    add(
      "skill_trigger_once_per_candle",
      "triggerPolicy.oncePerCandle must be true or false",
    );

  // Venues
  if (!Array.isArray(raw.venues) || raw.venues.length === 0) {
    add("skill_venues", "venues must be a non-empty list");
  } else {
    for (const v of raw.venues) {
      if (!(VENUES as readonly unknown[]).includes(v))
        add(
          "skill_venue_unknown",
          `unknown venue "${String(v)}" (allowed: ${VENUES.join(", ")})`,
        );
    }
  }

  // Signal thresholds and data diet (optional).
  for (const [code, reason] of signalIssues(raw.signals, raw.data))
    add(code, reason);
  // Market boundaries (optional).
  for (const [code, reason] of universeIssues(raw.universe)) add(code, reason);

  // Risk — always required
  if (!isObj(raw.risk)) {
    add("skill_risk", "risk block is required (the caps the agent runs under)");
  } else {
    const r = raw.risk;
    if (r.entryPredicates !== undefined) {
      const problems = entryPredicateIssues(r.entryPredicates);
      issues.push(...problems);
      // Without candles a candle condition has no evidence, so it would refuse
      // every entry in silence.
      if (
        problems.length === 0 &&
        (r.entryPredicates as EntryPredicate[]).some(isCandleCondition) &&
        !(
          Array.isArray(raw.capabilities) &&
          raw.capabilities.includes("indicators")
        )
      )
        add(
          "entry_predicate_indicators",
          "risk.entryPredicates reads candles: add `indicators` to capabilities",
        );
    }
    if (!isPosNum(r.maxLeverage))
      add("skill_risk_leverage", "risk.maxLeverage must be a positive number");
    else if ((r.maxLeverage as number) > 20)
      add(
        "skill_risk_leverage_cap",
        "risk.maxLeverage cannot exceed the server cap of 20",
      );
    if (!isPosNum(r.perTradeMarginMusd))
      add(
        "skill_risk_margin",
        "risk.perTradeMarginMusd must be a positive number",
      );
    if (!isPosNum(r.maxConcurrentPositions))
      add(
        "skill_risk_positions",
        "risk.maxConcurrentPositions must be a positive number",
      );
    if (typeof r.requireStopLoss !== "boolean")
      add("skill_risk_sl", "risk.requireStopLoss must be true or false");
    if (
      r.holdToStopOrTarget !== undefined &&
      typeof r.holdToStopOrTarget !== "boolean"
    )
      add(
        "skill_risk_hold",
        "risk.holdToStopOrTarget must be true or false (omit to let the model manage open trades)",
      );
    if (r.minStopDistancePct !== undefined) {
      const d = r.minStopDistancePct;
      if (typeof d !== "number" || !Number.isFinite(d) || d < 0.1 || d > 20)
        add(
          "skill_risk_stop_distance",
          "risk.minStopDistancePct must be a number between 0.1 and 20 (% of the price; omit for no floor)",
        );
    }
    if (r.minStopDistanceAtr !== undefined) {
      const d = r.minStopDistanceAtr;
      if (typeof d !== "number" || !Number.isFinite(d) || d < 0.5 || d > 20)
        add(
          "skill_risk_stop_distance",
          "risk.minStopDistanceAtr must be a number between 0.5 and 20 (times atr14; omit for no floor)",
        );
    }
    if (r.targetR !== undefined) {
      const d = r.targetR;
      if (typeof d !== "number" || !Number.isFinite(d) || d < 0.5 || d > 10)
        add(
          "skill_risk_target",
          "risk.targetR must be a number between 0.5 and 10 (times the distance to the stop; omit to let the model pick the target)",
        );
    }
    if (!Array.isArray(r.watchlist) || r.watchlist.length === 0)
      add(
        "skill_risk_watchlist",
        "risk.watchlist must be a non-empty list of symbols",
      );
    // Optional PM entry floor: absent means no floor; present must be a finite
    // number of probability points in [0, 100].
    if (r.pmMinEntryProbabilityPct !== undefined) {
      const f = r.pmMinEntryProbabilityPct;
      if (typeof f !== "number" || !Number.isFinite(f) || f < 0 || f > 100)
        add(
          "skill_risk_pm_entry_floor",
          "risk.pmMinEntryProbabilityPct must be a number between 0 and 100 (points; omit for no floor)",
        );
    }
    if (r.pmMinEdgeGapPct !== undefined) {
      const g = r.pmMinEdgeGapPct;
      if (typeof g !== "number" || !Number.isFinite(g) || g < 0 || g > 100)
        add(
          "skill_risk_pm_edge_gap",
          "risk.pmMinEdgeGapPct must be a number between 0 and 100 (% of the gap to 100; omit for the global minimum edge only)",
        );
    }
    if (r.pmMaxEdgePoints !== undefined) {
      const m = r.pmMaxEdgePoints;
      if (typeof m !== "number" || !Number.isFinite(m) || m < 0 || m > 100)
        add(
          "skill_risk_pm_max_edge",
          "risk.pmMaxEdgePoints must be a number between 0 and 100 (points over cost; omit for no cap)",
        );
    }
    if (r.pmMaxOpenPerEvent !== undefined) {
      const n = r.pmMaxOpenPerEvent;
      if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > 50)
        add(
          "skill_risk_pm_per_event",
          "risk.pmMaxOpenPerEvent must be a whole number between 1 and 50 (omit for no per-event cap)",
        );
    }
    if (r.pmMaxOpenPerCoinHorizon !== undefined) {
      const n = r.pmMaxOpenPerCoinHorizon;
      if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > 50)
        add(
          "skill_risk_pm_coin_horizon",
          "risk.pmMaxOpenPerCoinHorizon must be a whole number between 1 and 50 (omit for no per-coin-horizon cap)",
        );
    }
    if (r.pmMinMinutesToClose !== undefined) {
      const m = r.pmMinMinutesToClose;
      if (typeof m !== "number" || !Number.isFinite(m) || m < 0 || m > 10_080)
        add(
          "skill_risk_pm_close_cutoff",
          "risk.pmMinMinutesToClose must be a number of minutes between 0 and 10080 (omit for no cutoff)",
        );
    }
    if (r.pmMaxDaysToClose !== undefined) {
      const d = r.pmMaxDaysToClose;
      if (typeof d !== "number" || !Number.isFinite(d) || d < 1 || d > 365)
        add(
          "skill_risk_pm_horizon",
          "risk.pmMaxDaysToClose must be a number of days between 1 and 365 (omit for no horizon)",
        );
    }
    // Fail-closed on the side restriction: a typo ("shorts_only") must never
    // silently mean "unrestricted" — that is exactly how a prose-only
    // constraint failed live on 2026-08-24.
    if (
      r.direction !== undefined &&
      r.direction !== "long_only" &&
      r.direction !== "short_only"
    )
      add(
        "skill_risk_direction",
        'risk.direction must be "long_only" or "short_only" (omit for both)',
      );
  }

  // Opt-in capital sizing is strict in BOTH hosting modes. The older `sizing`
  // prose block remains soft guidance and never silently activates this policy.
  if (raw.capitalSizing !== undefined)
    issues.push(...validateCapitalSizingPolicy(raw.capitalSizing));

  // Model
  if (raw.model === undefined) {
    if (mode === "self-host")
      add(
        "skill_model_required",
        "model is required for self-host (no hosted free-tier locally). Set model.provider + model.name.",
      );
  } else if (!isObj(raw.model)) {
    add("skill_model", "model must be an object with provider + name");
  } else {
    if (!(PROVIDERS as readonly unknown[]).includes(raw.model.provider))
      add(
        "skill_model_provider",
        `model.provider must be one of: ${PROVIDERS.join(", ")}`,
      );
    if (typeof raw.model.name !== "string" || !raw.model.name.trim())
      add("skill_model_name", "model.name is required");
    if (
      raw.model.provider === ("openai-compatible" as ProviderName) &&
      (typeof raw.model.baseUrl !== "string" || !raw.model.baseUrl.trim())
    )
      add(
        "skill_model_baseurl",
        "model.baseUrl is required for provider 'openai-compatible'",
      );
  }

  // objective (optional)
  if (raw.objective !== undefined) {
    if (!isObj(raw.objective)) {
      add("skill_objective", "objective must be an object");
    } else if (
      typeof raw.objective.primary !== "string" ||
      !(OBJECTIVE_PRIMARIES as readonly unknown[]).includes(
        raw.objective.primary,
      )
    ) {
      add(
        "skill_objective_primary",
        `objective.primary must be one of: ${OBJECTIVE_PRIMARIES.join(", ")}`,
      );
    }
  }

  // capabilities (optional, opt-in, reserved for a later slice)
  if (raw.capabilities !== undefined) {
    if (!Array.isArray(raw.capabilities)) {
      add("skill_capabilities", "capabilities must be a list");
    } else {
      for (const c of raw.capabilities) {
        if (!(ALLOWED_CAPABILITIES as readonly unknown[]).includes(c)) {
          add(
            "skill_capability_unknown",
            `unknown capability "${String(c)}" (allowed: ${ALLOWED_CAPABILITIES.join(", ")})`,
          );
        }
      }
    }
  }

  // Hosted mode: the safety policy blocks must be explicit.
  if (mode === "hosted") {
    if (!isObj(raw.limits)) {
      add("skill_limits_required", "limits block is required in hosted mode");
    } else {
      const l = raw.limits;
      if (!isNonNegNum(l.maxTradesPerDay))
        add(
          "skill_limits_trades",
          "limits.maxTradesPerDay must be a number >= 0 (0 = unlimited daily trades)",
        );
      if (!isPosNum(l.maxWritesPerCycle))
        add(
          "skill_limits_writes",
          "limits.maxWritesPerCycle must be a positive number",
        );
      // 0 = no daily loss cap: the runner only enforces a positive value and
      // the hosted API already accepts 0..50,000, so hosted validation must too.
      if (!isNonNegNum(l.maxDailyLossMusd))
        add(
          "skill_limits_loss",
          "limits.maxDailyLossMusd must be a number >= 0 (0 = no daily loss cap)",
        );
      if (!isPosNum(l.maxOpenMarginMusd))
        add(
          "skill_limits_open",
          "limits.maxOpenMarginMusd must be a positive number",
        );
    }
    if (!isObj(raw.abstention))
      add(
        "skill_abstention_required",
        "abstention block is required in hosted mode",
      );
    if (!isObj(raw.sync)) {
      add("skill_sync_required", "sync block is required in hosted mode");
    } else if (typeof raw.sync.requirePollBeforeWrite !== "boolean") {
      add(
        "skill_sync_poll",
        "sync.requirePollBeforeWrite must be true or false",
      );
    }
    if (!isObj(raw.killSwitch))
      add(
        "skill_killswitch_required",
        "killSwitch block is required in hosted mode",
      );
  }

  return { valid: issues.length === 0, issues };
}
