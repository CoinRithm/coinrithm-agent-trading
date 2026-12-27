import { describe, expect, it } from "vitest";
import { buildSpec, parseSkill } from "./skill.js";
import { renderFolderOfOne } from "./templates.js";
import { validateSkill } from "./skillValidator.js";

const fixture = () => parseSkill(renderFolderOfOne("fixture", "conservative"));

describe("skill authoring rejects malformed policies before execution", () => {
  it.each([
    ["name", "", "skill_name"],
    ["name", 7, "skill_name"],
    ["description", " ", "skill_description"],
    ["description", null, "skill_description"],
    ["spec", "future-version", "skill_spec_version"],
    ["trigger", null, "skill_trigger"],
    ["trigger.cadence", "soon", "skill_cadence"],
    ["venues", null, "skill_venues"],
    ["venues", [], "skill_venues"],
    ["venues", ["unknown"], "skill_venue_unknown"],
    ["risk", [], "skill_risk"],
    ["risk.maxLeverage", 0, "skill_risk_leverage"],
    ["risk.maxLeverage", 21, "skill_risk_leverage_cap"],
    ["risk.perTradeMarginMusd", Infinity, "skill_risk_margin"],
    ["risk.maxConcurrentPositions", "3", "skill_risk_positions"],
    ["risk.requireStopLoss", "false", "skill_risk_sl"],
    ["risk.holdToStopOrTarget", "yes", "skill_risk_hold"],
    ["risk.entryPredicates", [{ side: "long" }], "entry_predicate_config"],
    ["risk.minStopDistancePct", 0, "skill_risk_stop_distance"],
    ["risk.minStopDistancePct", 20.5, "skill_risk_stop_distance"],
    ["risk.minStopDistancePct", "2", "skill_risk_stop_distance"],
    ["risk.minStopDistanceAtr", 0.4, "skill_risk_stop_distance"],
    ["risk.minStopDistanceAtr", 21, "skill_risk_stop_distance"],
    ["risk.minStopDistanceAtr", "6", "skill_risk_stop_distance"],
    ["risk.watchlist", [], "skill_risk_watchlist"],
    ["risk.watchlist", "BTC", "skill_risk_watchlist"],
    ["risk.pmMinEntryProbabilityPct", -1, "skill_risk_pm_entry_floor"],
    ["risk.pmMinEntryProbabilityPct", 101, "skill_risk_pm_entry_floor"],
    ["risk.pmMinEntryProbabilityPct", "20", "skill_risk_pm_entry_floor"],
    ["model", null, "skill_model"],
    ["model", { provider: "unknown", name: "fixture" }, "skill_model_provider"],
    ["model.name", " ", "skill_model_name"],
    ["model.name", null, "skill_model_name"],
    [
      "model",
      { provider: "openai-compatible", name: "fixture" },
      "skill_model_baseurl",
    ],
    [
      "model",
      { provider: "openai-compatible", name: "fixture", baseUrl: " " },
      "skill_model_baseurl",
    ],
    ["objective", [], "skill_objective"],
    ["objective", { primary: "unknown" }, "skill_objective_primary"],
    ["objective", {}, "skill_objective_primary"],
    ["capabilities", "unknown", "skill_capabilities"],
    ["capabilities", ["unknown"], "skill_capability_unknown"],
    ["limits", null, "skill_limits_required"],
    ["limits.maxTradesPerDay", -1, "skill_limits_trades"],
    ["limits.maxWritesPerCycle", 0, "skill_limits_writes"],
    ["limits.maxDailyLossMusd", NaN, "skill_limits_loss"],
    ["limits.maxDailyLossMusd", -1, "skill_limits_loss"],
    ["limits.maxDailyLossMusd", "5000", "skill_limits_loss"],
    ["limits.maxDailyLossMusd", Infinity, "skill_limits_loss"],
    ["limits.maxOpenMarginMusd", null, "skill_limits_open"],
    ["abstention", null, "skill_abstention_required"],
    ["sync", null, "skill_sync_required"],
    ["sync.requirePollBeforeWrite", "yes", "skill_sync_poll"],
    ["killSwitch", false, "skill_killswitch_required"],
  ])("rejects %s=%j with %s", (path, value, code) => {
    const parsed = fixture();
    const keys = String(path).split(".");
    let target = parsed.raw;
    for (const key of keys.slice(0, -1))
      target = target[key] as Record<string, unknown>;
    target[keys.at(-1)!] = value;
    const result = validateSkill(parsed, "hosted");
    expect(result.valid).toBe(false);
    expect(result.issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ code })]),
    );
  });

  it("accepts an absent or in-range PM entry floor and compiles it verbatim", () => {
    const absent = fixture();
    expect(validateSkill(absent, "hosted").valid).toBe(true);
    expect(buildSpec(absent.raw).risk.pmMinEntryProbabilityPct).toBeUndefined();
    for (const floor of [0, 20, 100]) {
      const parsed = fixture();
      (parsed.raw.risk as Record<string, unknown>).pmMinEntryProbabilityPct =
        floor;
      expect(validateSkill(parsed, "hosted").valid).toBe(true);
      expect(buildSpec(parsed.raw).risk.pmMinEntryProbabilityPct).toBe(floor);
    }
    // A malformed explicit value is preserved as written so hosted validation
    // rejects it; it never becomes "absent = no floor".
    const garbage = fixture();
    (garbage.raw.risk as Record<string, unknown>).pmMinEntryProbabilityPct =
      "20";
    expect(buildSpec(garbage.raw).risk.pmMinEntryProbabilityPct).toBe(
      "20" as never,
    );
    expect(validateSkill(garbage, "hosted").valid).toBe(false);
  });

  it("carries the cost rules only when the agent has them", () => {
    const plain = fixture();
    expect(plain.spec.risk).not.toHaveProperty("minStopDistancePct");
    expect(plain.spec.triggerPolicy).not.toHaveProperty("oncePerCandle");
    expect(plain.spec.risk).not.toHaveProperty("holdToStopOrTarget");
    const parsed = fixture();
    (parsed.raw.risk as Record<string, unknown>).minStopDistancePct = 2;
    (parsed.raw.risk as Record<string, unknown>).minStopDistanceAtr = 6;
    (parsed.raw.risk as Record<string, unknown>).holdToStopOrTarget = true;
    parsed.raw.triggerPolicy = { oncePerCandle: true };
    expect(validateSkill(parsed, "hosted").valid).toBe(true);
    const built = buildSpec(parsed.raw);
    expect(built.risk.minStopDistancePct).toBe(2);
    expect(built.risk.minStopDistanceAtr).toBe(6);
    expect(built.risk.holdToStopOrTarget).toBe(true);
    expect(built.triggerPolicy?.oncePerCandle).toBe(true);
    parsed.raw.triggerPolicy = { oncePerCandle: "yes" };
    expect(validateSkill(parsed, "hosted").issues.map((i) => i.code)).toEqual([
      "skill_trigger_once_per_candle",
    ]);
  });

  it("requires a self-host model while permitting the hosted default", () => {
    const parsed = fixture();
    delete parsed.raw.model;
    expect(validateSkill(parsed).issues).toContainEqual(
      expect.objectContaining({ code: "skill_model_required" }),
    );
    expect(validateSkill(parsed, "hosted")).toEqual({
      valid: true,
      issues: [],
    });
  });

  it("accepts an explicit compatible endpoint and unlimited daily trade sentinel", () => {
    const parsed = fixture();
    parsed.raw.model = {
      provider: "openai-compatible",
      name: "fixture",
      baseUrl: "https://fixture.invalid/v1",
    };
    (parsed.raw.limits as Record<string, unknown>).maxTradesPerDay = 0;
    expect(validateSkill(parsed, "hosted")).toEqual({
      valid: true,
      issues: [],
    });
  });

  it("accepts a hosted daily loss cap of 0 as off, like the runner and the API", () => {
    const parsed = fixture();
    (parsed.raw.limits as Record<string, unknown>).maxDailyLossMusd = 0;
    expect(validateSkill(parsed, "hosted")).toEqual({
      valid: true,
      issues: [],
    });
  });
});
