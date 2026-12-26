import { describe, it, expect } from "vitest";
import {
  DECISION_JSON_SCHEMA,
  DECISION_JSON_SCHEMA_V1,
  parseDecision,
} from "./decision.js";

describe("actions string diagnostics retain rejection and no response content", () => {
  it.each([
    ["[]", "json_array_empty_valid_decision"],
    [
      JSON.stringify([{ type: "spot_cancel", orderId: 123 }]),
      "json_array_nonempty_valid_decision",
    ],
    [
      JSON.stringify([{ type: "unknown", secret: "PRIVATE_OUTPUT" }]),
      "json_array_invalid_decision",
    ],
    ["{}", "json_nonarray"],
    ['"[]"', "json_nonarray"],
    ["null", "json_nonarray"],
    ["PRIVATE_OUTPUT", "invalid_json"],
    ["", "empty_string_other_decision"],
    ["  \n", "empty_string_other_decision"],
    ["[{'type': 'spot_cancel'}]", "json5_array_invalid_decision"],
    ["[{'type': 'spot_cancel', 'orderId': 1}]", "json5_array_valid_decision"],
    ["[{type: 'spot_cancel', orderId: 1,},]", "json5_array_valid_decision"],
    [
      "[{'type': 'unknown', 'secret': 'PRIVATE_OUTPUT'}]",
      "json5_array_invalid_decision",
    ],
    ["[{'type': 'spot_cancel', 'orderId': Infinity}]", "non_json_array_text"],
    ["[{'type': 'spot_cancel', 'orderId': NaN}]", "non_json_array_text"],
    [
      "[{'type': 'spot_cancel', 'orderId': process.exit(1)}]",
      "non_json_array_text",
    ],
    ["[{'type': 'spot_cancel', 'orderId': 1}", "non_json_array_text"],
    ["[".repeat(65_537), "over_size_limit"],
  ])(
    "classifies encoded value %# without accepting it",
    (actions, diagnostic) => {
      const result = parseDecision(
        JSON.stringify({ decision: "act", actions }),
      );
      expect(result).toMatchObject({
        ok: false,
        actionsStringDiagnostic: diagnostic,
      });
      expect(result).not.toHaveProperty("decision");
      expect(JSON.stringify(result)).not.toContain("PRIVATE_OUTPUT");
    },
  );

  it("validates the complete decision and every decoded action diagnostically", () => {
    expect(parseDecision('{"decision":"skip","actions":"  "}')).toMatchObject({
      ok: false,
      actionsStringDiagnostic: "empty_string_valid_skip",
    });
    expect(
      parseDecision('{"decision":"skip","actions":"","extra":true}'),
    ).toMatchObject({
      ok: false,
      actionsStringDiagnostic: "empty_string_other_decision",
    });
    for (const obj of [
      { decision: "act", extra: true, actions: "[]" },
      {
        decision: "act",
        actions: JSON.stringify([
          { type: "spot_cancel", orderId: 1 },
          { type: "unknown" },
        ]),
      },
    ]) {
      expect(parseDecision(JSON.stringify(obj))).toMatchObject({
        ok: false,
        actionsStringDiagnostic: "json_array_invalid_decision",
      });
    }
    expect(
      parseDecision(
        JSON.stringify({
          decision: "act",
          extra: true,
          actions: "[{'type': 'spot_cancel', 'orderId': 1}]",
        }),
      ),
    ).toMatchObject({
      ok: false,
      actionsStringDiagnostic: "json5_array_invalid_decision",
    });
    expect(
      parseDecision(
        JSON.stringify({
          decision: "act",
          actions:
            "[{'type': 'spot_cancel', 'orderId': 1, '__proto__': {'polluted': true}}]",
        }),
      ),
    ).toMatchObject({
      ok: false,
      actionsStringDiagnostic: "non_json_array_text",
    });
    expect(Object.prototype).not.toHaveProperty("polluted");
    expect(
      parseDecision('{"decision":"act","actions":null}'),
    ).not.toHaveProperty("actionsStringDiagnostic", expect.any(String));
    expect(parseDecision('{"decision":"skip","actions":[]}')).toMatchObject({
      ok: true,
    });
  });
});

const open = {
  type: "futures_open",
  symbol: "BTC",
  side: "long",
  leverage: 3,
  marginMusd: 100,
  stopLossPrice: 60000,
};

describe("parseDecision", () => {
  it.each([
    "PRIVATE_MODEL_OUTPUT",
    '{"decision":PRIVATE_MODEL_OUTPUT}',
    '{"decision":"PRIVATE_MODEL_OUTPUT","actions":[]}',
    '{"decision":"skip","actions":[],"PRIVATE_MODEL_OUTPUT":true}',
    '{"decision":"act","actions":[{"type":"PRIVATE_MODEL_OUTPUT"}]}',
    '{"decision":"act","actions":[{"type":"spot_cancel","orderId":1,"PRIVATE_MODEL_OUTPUT":true}]}',
  ])("never includes rejected model content in parser error %#", (text) => {
    const result = parseDecision(text);
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain("PRIVATE_MODEL_OUTPUT");
  });

  it("preserves useful field/type diagnostics without accepting encoded actions", () => {
    expect(parseDecision('{"decision":"act","actions":"[]"}')).toMatchObject({
      ok: false,
      error: "actions: Expected array, received string",
      actionsStringDiagnostic: "json_array_empty_valid_decision",
    });
  });

  it("publishes a provider contract that makes act-without-actions impossible", () => {
    const conditions = DECISION_JSON_SCHEMA.allOf;
    expect(conditions[0].then.properties.actions.minItems).toBe(1);
    expect(conditions[1].then.properties.actions.maxItems).toBe(0);
    expect(DECISION_JSON_SCHEMA.properties.actions.items.oneOf).toHaveLength(6);
  });

  // The runner buys the outcome the model picked and drops a level above it, so
  // such a bet ran without its exit level.
  it("offers only the exit level that works for a bet, and still accepts the other", () => {
    const offered = JSON.stringify(DECISION_JSON_SCHEMA);
    expect(offered).toContain("probabilityBelow");
    expect(offered).not.toContain("probabilityAbove");
    expect(
      JSON.stringify(DECISION_JSON_SCHEMA_V1).replaceAll(
        '"probabilityAbove":{"type":"number","exclusiveMinimum":0,"maximum":100},',
        "",
      ),
    ).toBe(offered);
    for (const level of ["probabilityBelow", "probabilityAbove"])
      expect(
        parseDecision(
          JSON.stringify({
            decision: "act",
            actions: [
              {
                type: "pm_open",
                ref: "pm1",
                stakeMusd: 20,
                thesis: { summary: "edge", invalidation: { [level]: 40 } },
              },
            ],
          }),
        ),
      ).toMatchObject({
        ok: true,
        decision: { actions: [{ thesis: { invalidation: { [level]: 40 } } }] },
      });
  });

  it("parses a valid futures_open decision", () => {
    const r = parseDecision(
      JSON.stringify({
        decision: "act",
        confidence: 0.7,
        reason: "momentum",
        actions: [open],
      }),
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.decision.actions[0].type).toBe("futures_open");
  });

  it("normalizes decision-verb synonyms (manage/trade -> act, hold/wait -> skip)", () => {
    // Weak/instruct models answer with a natural-language verb instead of the
    // strict enum, which used to fail-closed the WHOLE cycle (live: Carl /
    // Nemotron returning "manage" repeatedly).
    const manage = parseDecision(
      JSON.stringify({ decision: "manage", actions: [open] }),
    );
    expect(manage.ok).toBe(true);
    if (manage.ok) {
      expect(manage.decision.decision).toBe("act");
      expect(manage.decision.actions[0].type).toBe("futures_open");
    }
    for (const verb of ["trade", "MANAGE", "adjust", "open"]) {
      const r = parseDecision(
        JSON.stringify({ decision: verb, actions: [open] }),
      );
      expect(r.ok && r.decision.decision).toBe("act");
    }
    for (const verb of ["hold", "wait", "monitor", "NOTHING"]) {
      const r = parseDecision(JSON.stringify({ decision: verb, actions: [] }));
      expect(r.ok && r.decision.decision).toBe("skip");
    }
  });

  it("still rejects an unrecognised decision verb (no silent coercion)", () => {
    expect(
      parseDecision(JSON.stringify({ decision: "yolo", actions: [] })).ok,
    ).toBe(false);
  });

  it("parses fenced JSON and a bare skip", () => {
    expect(parseDecision('```json\n{"decision":"skip"}\n```').ok).toBe(true);
  });

  it("fails on invalid JSON", () => {
    expect(parseDecision("not json at all").ok).toBe(false);
  });

  it("fails on an unknown action type (free-form tool/endpoint)", () => {
    expect(
      parseDecision(
        JSON.stringify({
          decision: "act",
          actions: [{ type: "http_get", url: "http://x" }],
        }),
      ).ok,
    ).toBe(false);
  });

  it("fails on an extra unknown field in an action", () => {
    expect(
      parseDecision(
        JSON.stringify({
          decision: "act",
          actions: [{ ...open, evilField: true }],
        }),
      ).ok,
    ).toBe(false);
  });

  it("fails on a missing required action field", () => {
    expect(
      parseDecision(
        JSON.stringify({
          decision: "act",
          actions: [{ type: "futures_open", symbol: "BTC", side: "long" }],
        }),
      ).ok,
    ).toBe(false);
  });

  it("parses spot and pm actions", () => {
    expect(
      parseDecision(
        JSON.stringify({
          decision: "act",
          actions: [
            {
              type: "spot_order",
              symbol: "BTC",
              side: "buy",
              orderType: "market",
              quantity: 0.001,
            },
          ],
        }),
      ).ok,
    ).toBe(true);
    expect(
      parseDecision(
        JSON.stringify({
          decision: "act",
          actions: [{ type: "spot_cancel", orderId: 5 }],
        }),
      ).ok,
    ).toBe(true);
    expect(
      parseDecision(
        JSON.stringify({
          decision: "act",
          actions: [
            {
              type: "pm_open",
              source: "kalshi",
              slug: "x",
              outcomeExternalMarketId: "y",
              stakeMusd: 10,
            },
          ],
        }),
      ).ok,
    ).toBe(true);
    // ref-only pm_open (the new short-ref form) parses — the runner resolves the ref.
    expect(
      parseDecision(
        JSON.stringify({
          decision: "act",
          actions: [{ type: "pm_open", ref: "pm3", stakeMusd: 10 }],
        }),
      ).ok,
    ).toBe(true);
  });

  it("coerces stringified numbers from small models (the Arena positionId bug)", () => {
    const close = parseDecision(
      JSON.stringify({
        decision: "act",
        actions: [{ type: "futures_close", positionId: "12345" }],
      }),
    );
    expect(close.ok).toBe(true);
    if (close.ok) {
      const a = close.decision.actions[0] as { positionId: number };
      expect(a.positionId).toBe(12345);
      expect(typeof a.positionId).toBe("number");
    }
    const opened = parseDecision(
      JSON.stringify({
        decision: "act",
        confidence: "0.8",
        actions: [{ ...open, leverage: "3", marginMusd: "100" }],
      }),
    );
    expect(opened.ok).toBe(true);
    if (opened.ok) {
      const a = opened.decision.actions[0] as {
        leverage: number;
        marginMusd: number;
      };
      expect(a.leverage).toBe(3);
      expect(a.marginMusd).toBe(100);
      expect(opened.decision.confidence).toBe(0.8);
    }
  });

  it("still fails closed on a non-numeric string where a number is required", () => {
    expect(
      parseDecision(
        JSON.stringify({
          decision: "act",
          actions: [{ type: "futures_close", positionId: "pos#5" }],
        }),
      ).ok,
    ).toBe(false);
    expect(
      parseDecision(
        JSON.stringify({
          decision: "act",
          actions: [{ type: "futures_close", positionId: "" }],
        }),
      ).ok,
    ).toBe(false);
  });

  describe("pm_open forecastProbability (independent forecast, tolerant parse)", () => {
    const pm = (extra: Record<string, unknown>) =>
      parseDecision(
        JSON.stringify({
          decision: "act",
          actions: [{ type: "pm_open", ref: "pm2", stakeMusd: 10, ...extra }],
        }),
      );

    it("parses a numeric forecastProbability onto the pm_open action", () => {
      const r = pm({ forecastProbability: 62 });
      expect(r.ok).toBe(true);
      if (r.ok) {
        const a = r.decision.actions[0] as { forecastProbability?: number };
        expect(a.forecastProbability).toBe(62);
      }
    });

    it("coerces a stringified forecastProbability from weak models", () => {
      const r = pm({ forecastProbability: "62.5" });
      expect(r.ok).toBe(true);
      if (r.ok) {
        const a = r.decision.actions[0] as { forecastProbability?: number };
        expect(a.forecastProbability).toBe(62.5);
      }
    });

    it("tolerates a non-numeric forecast: field omitted, action STILL parses (never blocks the trade)", () => {
      const r = pm({ forecastProbability: "not-a-number" });
      expect(r.ok).toBe(true);
      if (r.ok) {
        const a = r.decision.actions[0] as { forecastProbability?: number };
        expect(a.forecastProbability).toBeUndefined();
        // the trade itself is intact
        expect(a).toMatchObject({ type: "pm_open", stakeMusd: 10 });
      }
    });

    it("passes an out-of-range forecast THROUGH (the runner clamps, not the parser)", () => {
      const r = pm({ forecastProbability: 150 });
      expect(r.ok).toBe(true);
      if (r.ok) {
        const a = r.decision.actions[0] as { forecastProbability?: number };
        expect(a.forecastProbability).toBe(150);
      }
    });

    it("omits the field entirely when the model does not forecast", () => {
      const r = pm({});
      expect(r.ok).toBe(true);
      if (r.ok) {
        const a = r.decision.actions[0] as { forecastProbability?: number };
        expect(a.forecastProbability).toBeUndefined();
      }
    });
  });
});

describe("action confidence tolerance (fleet fail-closed fix, 2026-08-19)", () => {
  it("accepts the confidence key on futures_set_sltp and spot_cancel instead of fail-closing the whole decision", () => {
    // Exact observed failing shape: the contract asks for per-action
    // confidence, models copy it onto EVERY action, and the two schemas
    // without the key discarded the entire decision under .strict().
    const out = parseDecision(
      JSON.stringify({
        decision: "act",
        confidence: 0.7,
        reason: "manage",
        actions: [
          {
            type: "futures_set_sltp",
            positionId: 12,
            stopLossPrice: 100,
            confidence: 0.7,
          },
          { type: "spot_cancel", orderId: 4, confidence: "0.6" },
        ],
      }),
    );
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.decision.actions).toHaveLength(2);
      expect(out.decision.actions[0].type).toBe("futures_set_sltp");
      expect(out.decision.actions[1].type).toBe("spot_cancel");
    }
  });
});

// Cycle records store these strings as the skip reason and the revision views
// group by the exact text, so the zod 3 wording is held after the zod 4
// upgrade (2026-11-18). Each expected string is what zod 3.25 produced.
describe("rejection wording is unchanged by the zod 4 upgrade", () => {
  const ACTION_TYPES =
    "'futures_open' | 'futures_close' | 'futures_set_sltp' | 'spot_order' | 'spot_cancel' | 'pm_open'";
  const open = (extra: Record<string, unknown>) =>
    JSON.stringify({
      decision: "act",
      actions: [
        {
          type: "futures_open",
          symbol: "BTC",
          side: "long",
          leverage: 2,
          marginMusd: 10,
          ...extra,
        },
      ],
    });

  it.each([
    ['{"actions":[]}', "decision: Required"],
    [
      '{"decision":3,"actions":[]}',
      "decision: Expected 'skip' | 'act', received number",
    ],
    ['{"decision":"maybe","actions":[]}', "decision: Invalid enum value"],
    [open({ side: undefined }), "actions.0.side: Required"],
    [
      open({ side: 1 }),
      "actions.0.side: Expected 'long' | 'short', received number",
    ],
    [open({ side: "up" }), "actions.0.side: Invalid enum value"],
    [open({ symbol: undefined }), "actions.0.symbol: Required"],
    [
      open({ symbol: "" }),
      "actions.0.symbol: String must contain at least 1 character(s)",
    ],
    [
      open({ leverage: 0 }),
      "actions.0.leverage: Number must be greater than 0",
    ],
    [
      '{"decision":"act","actions":[{"type":"futures_close","positionId":1,"fraction":1.5}]}',
      "actions.0.fraction: Number must be less than or equal to 1",
    ],
    [
      JSON.stringify({ decision: "skip", rationale: "x".repeat(1201) }),
      "rationale: String must contain at most 1200 character(s)",
    ],
    [
      '{"decision":"act","actions":[{"type":"teleport"}]}',
      `actions.0.type: Invalid discriminator value. Expected ${ACTION_TYPES}`,
    ],
    [
      '{"decision":"act","actions":[{"symbol":"BTC"}]}',
      `actions.0.type: Invalid discriminator value. Expected ${ACTION_TYPES}`,
    ],
  ])("rejection %# keeps its wording", (text, expected) => {
    const result = parseDecision(text);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.split("; ")).toContain(expected);
  });
});
