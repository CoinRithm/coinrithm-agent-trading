import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, statSync } from "fs";
import { join } from "path";
import {
  resolveAgent,
  hostedProseBudget,
  HOSTED_PROSE_MAX_CHARS,
} from "./resolve.js";
import { entryConditionText, fullyRuled } from "./entryPredicates.js";
import { loadAgent } from "./skill.js";

// Every shipped example bundle must be deployable on the HOSTED path.
//
// WHY (2026-08-19): three house bundles quietly exceeded the 8,000-char hosted
// strategy budget — contrarian-carl, olivia-calibrated-quant, mia-trend-rider.
// Nothing in the repo checked, so the breakage only surfaced in production: the
// Studio's deploy wizard pre-filled its editor with a truncated copy, and users
// forking those templates deployed agents whose strategy was cut mid-sentence.
// Measured on prod that day, 11 user agents were running such forks, each
// missing the tail of the document — which is exactly where the risk rules sit.
//
// The README calls these bundles fork-ready. A bundle that cannot round-trip
// through the hosted editor is not fork-ready, so "it fits" is part of the
// contract and belongs in the test suite, not in a reviewer's memory.
//
// If a future bundle is deliberately self-host-only (no hosted cap applies),
// add it to SELF_HOST_ONLY with a reason. Do NOT relax the assertion — the
// whole point is that the exception has to be stated out loud.
const SELF_HOST_ONLY: Record<string, string> = {};

const examplesDir = join(
  __dirname,
  "..",
  "..",
  "..",
  "..",
  "examples",
  "agents",
);

// A bundle is a directory with a keystone. `_shared/` and any future support
// directory carry no agent.md/SKILL.md and are not deployable units.
const bundleDirs = readdirSync(examplesDir).filter((name) => {
  const p = join(examplesDir, name);
  if (!statSync(p).isDirectory()) return false;
  return existsSync(join(p, "agent.md")) || existsSync(join(p, "SKILL.md"));
});

describe("example bundles stay hosted-deployable", () => {
  it("finds the example bundles (guards against a silently empty suite)", () => {
    // A path typo would make every it.each below vacuously pass.
    expect(bundleDirs.length).toBeGreaterThanOrEqual(5);
  });

  for (const name of bundleDirs) {
    const skipReason = SELF_HOST_ONLY[name];
    const label = skipReason
      ? `${name} is self-host only (${skipReason})`
      : `${name} merged prose fits the hosted budget`;

    it(label, () => {
      const resolved = resolveAgent(join(examplesDir, name));
      const budget = hostedProseBudget(resolved.mergedProse);
      if (skipReason) {
        expect(budget.used).toBeGreaterThan(0);
        return;
      }
      expect(
        budget.fits,
        `${name}: merged prose is ${budget.used} chars, ${budget.over} over the ` +
          `${HOSTED_PROSE_MAX_CHARS} hosted limit. Forking it in the Studio would ` +
          `truncate the strategy. Trim the bundle (see pia-pump-fader at ~7.9k for ` +
          `the density target) rather than raising the cap.`,
      ).toBe(true);
    });
  }
});

// The four house rules as the two-year replay ran them (2026-12-27). The runner
// decides on the conditions, not on the prose, so a slip in one line of
// risk.yaml would quietly trade a rule nobody has tested.
describe("house entry rules match the replayed ones", () => {
  const bitcoin = "BTC change7d >= 0%";
  it.each([
    [
      "leo-breakout-hunter",
      `long only when close at or above the high of the 20 candles before and ema20 above ema50 and change24h >= 0% and ${bitcoin}; short only when close at or below the low of the 20 candles before and ema20 at or below ema50 and change24h <= 0%`,
    ],
    [
      "mia-trend-rider",
      `long only when change7d >= 3% and change24h >= 0% and ema20 above ema50 and close above ema20 and close within 1 x atr14 of ema20 and ${bitcoin}; short only when change7d <= -3% and change24h <= 0% and ema20 at or below ema50 and close at or below ema20 and close within 1 x atr14 of ema20`,
    ],
    [
      "contrarian-carl",
      `long only when change7d >= 3% and rsi14 <= 35 and ${bitcoin}; short only when change7d <= -3% and rsi14 >= 65`,
    ],
    [
      "sam-risk-managed-swinger",
      `long only when change7d >= 3% and ema20 above ema50 and close within 1 x atr14 of ema50 and rsi14 <= 50 and ${bitcoin}; short only when change7d <= -3% and ema20 at or below ema50 and close within 1 x atr14 of ema50 and rsi14 >= 50`,
    ],
  ])("%s", (name, rule) => {
    const { spec } = loadAgent(join(examplesDir, name), "hosted");
    expect(entryConditionText(spec.risk.entryPredicates ?? [])).toBe(rule);
    expect(fullyRuled(spec)).toBe(true);
    // The replay entered within 30 minutes of the close, and in every coin.
    expect(
      spec.risk.entryPredicates?.every((c) => c.maxAgeSeconds === 1800),
    ).toBe(true);
    expect(spec.limits.maxWritesPerCycle).toBe(
      spec.risk.maxConcurrentPositions,
    );
  });
});
