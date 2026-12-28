import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildDailyRiskBudget,
  buildFuturesCapacity,
  buildSystemPrompt,
  buildUserPrompt,
  formatPmResolutions,
  OBJECTIVE_GUIDANCE,
  objectiveLine,
  stopBoundLines,
} from "./prompt.js";
import { loadAgent, parseSkill } from "./skill.js";
import { renderFolderOfOne } from "./templates.js";
import { AgentSpec, Observation, PmResolution } from "./types.js";
import { lastRejectionsOf } from "./runner.js";
import { newState } from "./state.js";

const baseObs = (over: Partial<Observation> = {}): Observation => ({
  asOf: "t",
  scopes: ["read", "trade:pm"],
  cashAvailableMusd: 1000,
  equityMusd: 50000,
  openPositions: [],
  openOrders: [],
  pmPositions: [],
  pmResolutions: [],
  pmMarkets: [],
  watch: [],
  setups: [],
  syncCursor: null,
  newClosedTrades: [],
  polledBeforeWrite: true,
  ...over,
});

describe("futures entry rules stated with the agent's own numbers", () => {
  const policy = (minRewardRisk: number) => ({
    version: "equity_fraction_v1" as const,
    futuresRiskPct: 0.5,
    pmMaxLossPct: 1,
    perTicketCapitalPct: 10,
    totalCapitalPct: 40,
    cashReservePct: 20,
    minRewardRisk,
  });
  const held = (
    symbol: string,
    venue: "futures" | "spot" = "futures",
    status = "open",
  ) => ({ venue, id: 7, symbol, status, side: "long" });

  it("states the exact fee-inclusive reward:risk floor for a new position", () => {
    const text = buildUserPrompt(baseObs(), undefined, {
      venues: ["futures"],
      capitalSizing: policy(2),
    });
    expect(text).toContain("REWARD:RISK FLOOR 2 ");
    expect(text).toContain("capital_quote_reward_risk_too_low");
    expect(text).toContain("A target exactly 2x the stop distance FAILS");
    // Nothing held: no add rule.
    expect(text).not.toContain("You already hold futures on");
    // The runner sets the target itself, so there is no target to judge.
    expect(
      buildUserPrompt(baseObs(), undefined, {
        venues: ["futures"],
        capitalSizing: policy(2),
        targetR: 3,
      }),
    ).not.toContain("REWARD:RISK FLOOR");
  });

  it("forbids adds under a capital policy (sizing needs SL/TP, an add cannot carry them)", () => {
    const text = buildUserPrompt(
      baseObs({
        openPositions: [
          held("btc"),
          held("BTC"),
          held("ETH"),
          held("SOL", "spot"),
          held("XRP", "futures", "closed"),
        ] as Observation["openPositions"],
      }),
      undefined,
      { venues: ["futures"], capitalSizing: policy(1) },
    );
    expect(text).toContain(
      "You already hold futures on BTC, ETH. Under your capital policy you cannot ADD",
    );
    expect(text).toContain("Propose NO futures_open on BTC, ETH");
    expect(text).not.toMatch(/hold futures on [^.]*(SOL|XRP)/);
  });

  it("without a capital policy an add is allowed but must carry no SL/TP, and no floor is stated", () => {
    const text = buildUserPrompt(
      baseObs({ openPositions: [held("BTC")] as Observation["openPositions"] }),
      undefined,
      { venues: ["futures"] },
    );
    expect(text).toContain(
      "A futures_open on any of them is an ADD and must carry NO stopLossPrice or takeProfitPrice",
    );
    expect(text).not.toContain("REWARD:RISK FLOOR");
  });

  it("forbids adds when every open needs a stop, which an add cannot carry", () => {
    const text = buildUserPrompt(
      baseObs({ openPositions: [held("BTC")] as Observation["openPositions"] }),
      undefined,
      { venues: ["futures"], requireStopLoss: true },
    );
    expect(text).toContain("You already hold futures on BTC. You cannot ADD");
    expect(text).toContain("Propose NO futures_open on BTC");
    expect(text).not.toContain("is an ADD and must carry NO");
  });

  it("says nothing when futures opens are withheld or futures is not a venue", () => {
    const obs = baseObs({
      openPositions: [held("BTC")] as Observation["openPositions"],
    });
    for (const text of [
      buildUserPrompt(obs, undefined, {
        venues: ["futures"],
        capitalSizing: policy(2),
        excludeActionTypes: ["futures_open"],
      }),
      buildUserPrompt(obs, undefined, {
        venues: ["pm"],
        capitalSizing: policy(2),
      }),
    ]) {
      expect(text).not.toContain("REWARD:RISK FLOOR");
      expect(text).not.toContain("You already hold futures on");
    }
  });

  it("uses each house template's own floor (and none for a PM-only template)", () => {
    const root = fileURLToPath(
      new URL("../../../../examples/agents/", import.meta.url),
    );
    const seen: Record<string, number | null> = {};
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith("_")) continue;
      const agent = loadAgent(join(root, entry.name));
      if (!agent.spec.capitalSizing) continue;
      const text = buildUserPrompt(baseObs(), undefined, {
        venues: agent.spec.venues,
        capitalSizing: agent.spec.capitalSizing,
      });
      const m = text.match(/REWARD:RISK FLOOR (\S+) /);
      seen[entry.name] = m ? Number(m[1]) : null;
      if (agent.spec.venues.includes("futures"))
        expect(seen[entry.name]).toBe(agent.spec.capitalSizing.minRewardRisk);
      else expect(seen[entry.name]).toBeNull();
    }
    expect(seen).toMatchObject({
      "contrarian-carl": 3,
      "leo-breakout-hunter": 3,
      "mia-trend-rider": 3,
      "sam-risk-managed-swinger": 3,
    });
  });
});

// Each of these lines once told an agent something its own rules, its venues
// or the runner contradict. promptV1.test.ts holds the old wording.
describe("instructions the agent can really follow", () => {
  const system = (edit: (spec: AgentSpec) => void) => {
    const { spec } = parseSkill(renderFolderOfOne("a", "conservative"));
    edit(spec);
    return buildSystemPrompt(spec, "strategy");
  };
  const policy = {
    version: "equity_fraction_v1" as const,
    futuresRiskPct: 0.75,
    pmMaxLossPct: 1,
    perTicketCapitalPct: 10,
    totalCapitalPct: 40,
    cashReservePct: 20,
    minRewardRisk: 2,
  };

  it("offers an add only where the agent's rules let one through", () => {
    const offers = [
      "ADD only if you have margin room",
      "you may ADD to a confirming winner",
    ];
    const free = system((s) => void (s.risk.requireStopLoss = false));
    for (const offer of offers) {
      expect(free).toContain(offer);
      expect(system(() => {})).not.toContain(offer);
      expect(
        system((s) => {
          s.risk.requireStopLoss = false;
          s.capitalSizing = policy;
        }),
      ).not.toContain(offer);
    }
  });

  it("gives an agent without a coin venue no rules about setups, stops and exits", () => {
    const sections = [
      "## Flagged setups this cycle",
      "## After you act",
      "## Manage your open positions",
    ];
    const pmOnly = system((s) => void (s.venues = ["pm"]));
    const spotOnly = system((s) => void (s.venues = ["spot"]));
    for (const section of sections) {
      expect(pmOnly).not.toContain(section);
      expect(spotOnly).toContain(section);
    }
    expect(pmOnly).toContain("## How to act");
    for (const text of [pmOnly, spotOnly])
      expect(text).not.toContain("futures_set_sltp");
  });

  it("keeps PM-only advice consistent with settlement and the action schema", () => {
    const { spec } = parseSkill(renderFolderOfOne("a", "conservative"));
    spec.venues = ["pm"];
    spec.capabilities = ["news"];
    spec.objective = { primary: "risk_adjusted" };
    spec.capitalSizing = policy;
    const text = buildSystemPrompt(spec, "strategy");
    expect(text).toContain("probabilityBelow");
    expect(text).toContain("cannot be closed before settlement");
    expect(text).toContain("Invalidation does not sell");
    expect(text).toContain("PM stakes");
    expect(text).not.toMatch(
      /futures|\bstops?\b|discretionary close|runner enforces the exit|TAKE THE POSITION|probabilityAbove/,
    );
    const legacy = buildSystemPrompt(spec, "strategy", { promptV1: true });
    expect(legacy).toContain("protected with a stop");
    spec.venues = ["pm", "futures"];
    expect(buildSystemPrompt(spec, "strategy")).toContain(
      "protected with a stop",
    );
  });

  it("states the limit on spot buys that the capital policy enforces", () => {
    const limit = "within 0.75% of capitalBook.conservativeEquityMusd";
    const spot = (s: AgentSpec) => {
      s.venues = ["spot"];
      s.capitalSizing = policy;
    };
    expect(system(spot)).toContain(limit);
    expect(system((s) => void (s.venues = ["spot"]))).not.toContain(limit);
    expect(
      system((s) => {
        spot(s);
        s.venues = ["futures"];
      }),
    ).not.toContain(limit);
    expect(
      system((s) => {
        spot(s);
        s.risk.direction = "short_only";
      }),
    ).not.toContain(limit);
  });

  it("puts the close reason it asks for into the action's format", () => {
    const text = system(() => {});
    expect(text).toContain("in its `rationaleSummary`");
    expect(text).toContain(
      '{"type":"futures_close","positionId","fraction","rationaleSummary"}',
    );
  });

  it("calls the scan's coins gainers, which is all the scan looks for", () => {
    expect(system((s) => void (s.capabilities = ["universe_scan"]))).toContain(
      "today's strongest 24h GAINERS",
    );
  });

  it("asks for a forecast only together with a trade", () => {
    expect(
      system((s) => void (s.objective = { primary: "calibration" })),
    ).toContain("A forecast counts only when it comes with a trade");
  });
});

describe("the spot book in the cycle prompt", () => {
  const order = { id: 34, side: "sell", quantity: 10, status: "open" };
  const coin = { symbol: "LTC", coinId: "2", quantity: 73, valueUsd: 9_794 };
  const prompt = (
    over: Partial<Observation>,
    venues: AgentSpec["venues"] = ["futures", "spot"],
  ) => buildUserPrompt(baseObs(over), undefined, { venues });
  const flat = "there is NOTHING to manage or close this cycle";

  it("never says there is nothing to manage while an order rests", () => {
    const text = prompt({ openOrders: [order] });
    expect(text).toContain("You have 1 resting spot order (openOrders).");
    expect(text).not.toContain(flat);
    // No futures position: those two stay forbidden, the cancel does not.
    expect(text).toContain(
      "Do NOT emit any futures_close, futures_set_sltp action (you have no position id",
    );
  });

  it("shows the coins it owns, and what the list leaves out", () => {
    const text = prompt({ spotHoldings: [coin], spotUnlistedMusd: 250 });
    expect(text).toContain("spotHoldings lists the coins you own");
    expect(text).toContain("Another 250 mUSD of your book is in coins");
    expect(text).toContain(`"spotHoldings":[${JSON.stringify(coin)}]`);
    expect(text).not.toContain(flat);
    // No resting order, so nothing to cancel.
    expect(text).toContain("futures_set_sltp, spot_cancel action");
  });

  it("tells coins it could not name from none at all and from unknown", () => {
    expect(prompt({ spotHoldings: [], spotUnlistedMusd: 250 })).toContain(
      "About 250 mUSD of your book is in spot coins",
    );
    const none = prompt({ spotHoldings: [] });
    expect(none).toContain("You own no spot coins");
    expect(none).toContain(flat);
    const unknown = prompt({});
    expect(unknown).not.toContain("own no spot coins");
    expect(unknown).not.toContain("spotHoldings");
  });

  it("says nothing about spot to an agent without that venue", () => {
    const text = prompt({ spotHoldings: [coin] }, ["futures"]);
    expect(text).not.toContain("spotHoldings");
    expect(text).toContain(flat);
  });
});

describe("opt-in capital sizing prompt context", () => {
  const policy = {
    version: "equity_fraction_v1" as const,
    futuresRiskPct: 0.75,
    pmMaxLossPct: 2,
    perTicketCapitalPct: 6,
    totalCapitalPct: 40,
    cashReservePct: 20,
    minRewardRisk: 1.5,
  };
  it("explains amount replacement and includes only the already-captured capital evidence", () => {
    const spec = parseSkill(renderFolderOfOne("a", "conservative")).spec;
    spec.capitalSizing = policy;
    expect(buildSystemPrompt(spec, "strategy")).toContain(
      "REPLACES proposed futures margins and PM stakes",
    );
    const obs = baseObs({
      capitalBook: {
        status: "unavailable",
        reason: "independent_agent_book_unproven",
      },
    });
    const before = structuredClone(obs);
    const text = buildUserPrompt(obs, undefined, { capitalSizing: policy });
    const input = JSON.parse(text.match(/```json\n(.*)\n```/)![1]);
    expect(input.capitalBook).toEqual(obs.capitalBook);
    expect(input.capitalSizingPolicy).toEqual(policy);
    expect(text).toContain("NOT complete marked equity");
    expect(text).toContain(
      "Positions on other walletIds remain visible for management",
    );
    expect(text).toContain(
      "Missing/unavailable capitalBook means no new entries",
    );
    expect(obs).toEqual(before);
  });
  it("leaves legacy prompt bytes identical when capital evidence exists but the policy is omitted", () => {
    const obs = baseObs();
    const original = buildUserPrompt(obs);
    expect(
      buildUserPrompt({
        ...obs,
        capitalBook: { status: "unavailable", reason: "unavailable" },
      }),
    ).toBe(original);
    const spec = parseSkill(renderFolderOfOne("a", "conservative")).spec;
    const system = buildSystemPrompt(spec, "strategy");
    expect(
      buildSystemPrompt({ ...spec, capitalSizing: undefined }, "strategy"),
    ).toBe(system);
    const mechanical = {
      ...spec,
      model: { provider: "mechanical" as const, name: "market-implied" },
    };
    expect(
      buildSystemPrompt({ ...mechanical, capitalSizing: policy }, "strategy"),
    ).toBe(buildSystemPrompt(mechanical, "strategy"));
  });
});

describe("daily entry/add risk budget context", () => {
  it.each([
    { limit: 5, used: 2, remaining: 3 },
    { limit: 5, used: 5, remaining: 0 },
    { limit: 5, used: 7, remaining: 0 },
    { limit: 0, used: 999, remaining: null },
  ])(
    "renders limit=$limit used=$used as remaining=$remaining",
    ({ limit, used, remaining }) => {
      const spec = parseSkill(renderFolderOfOne("a", "conservative")).spec;
      spec.limits.maxTradesPerDay = limit;
      const state = newState("r");
      state.riskIncreasesToday = used;
      // Protective writes and calls must not reduce the available entry slots.
      state.writesToday = 2000;
      state.llmCallTimestamps = [1, 2, 3];
      const before = structuredClone(state);
      const budget = buildDailyRiskBudget(spec, state);
      expect(budget).toEqual({
        version: "coinrithm.daily-risk-budget.v1",
        utcDay: state.dayKey,
        limit: limit || null,
        used,
        remaining,
      });
      expect(state).toEqual(before);

      const obs = baseObs({
        openPositions: [
          { venue: "futures", id: 7, symbol: "BTC", status: "open" },
        ],
        openOrders: [{ id: 8, symbol: "ETH" }],
      });
      const out = buildUserPrompt(obs, undefined, { dailyRiskBudget: budget });
      const input = JSON.parse(out.match(/```json\n(.*)\n```/)![1]);
      expect(input.dailyRiskBudget).toEqual(budget);
      expect(input.openPositions).toEqual(obs.openPositions);
      expect(input.openOrders).toEqual(obs.openOrders);
      expect(input.cashAvailableMusd).toBe(obs.cashAvailableMusd);
      expect(input.equityMusd).toBe(obs.equityMusd);
      expect(out.match(/"openPositions":/g)).toHaveLength(1);
      expect(out).toContain(
        "futures_open (including adds) / spot_order buys / pm_open",
      );
      expect(out).toContain("NOT a model-call, API-call or total-write budget");
      expect(out).toContain(
        "Multiple entries/adds in one decision share the remaining slots",
      );
      expect(out).toContain("Closing does not restore a used slot");
      expect(out).toContain(
        "futures_close / futures_set_sltp / spot_order sells / spot_cancel",
      );
      expect(out).toContain(
        "remain available when the entry/add budget is exhausted",
      );
      expect(out.includes("EXHAUSTED until the next UTC day")).toBe(
        remaining === 0,
      );
    },
  );

  it("keeps budget action guidance scoped to enabled venues", () => {
    const spec = parseSkill(renderFolderOfOne("a", "conservative")).spec;
    const out = buildUserPrompt(baseObs(), undefined, {
      venues: ["futures"],
      dailyRiskBudget: buildDailyRiskBudget(spec, newState("r")),
    });
    expect(out).toContain("futures_open (including adds)");
    expect(out).toContain("futures_set_sltp");
    expect(out).not.toMatch(/pm_open|spot_order|spot_cancel/);
  });

  it("does not invent an allowance for callers without runtime state", () => {
    const out = buildUserPrompt(baseObs());
    expect(out).not.toContain("dailyRiskBudget");
    expect(out).not.toContain("EXHAUSTED");
  });

  it("makes budget exhaustion outrank setup pressure without forbidding protection", () => {
    const spec = parseSkill(renderFolderOfOne("a", "conservative")).spec;
    expect(buildSystemPrompt(spec, "strategy")).toContain(
      "exhaustion is a legitimate skip for new risk, never a reason to skip otherwise-valid closes or protection",
    );
  });
});

describe("capacity-aware action guidance", () => {
  const excluded = { excludeActionTypes: ["futures_open"] as const };
  const examples = (prompt: string) =>
    [...prompt.matchAll(/^- \{"type":"([^"]+)"/gm)].map((match) => match[1]);

  it("withholds only the entry example while retaining management and enabled venues", () => {
    const spec = parseSkill(renderFolderOfOne("a", "conservative")).spec;
    spec.venues = ["futures", "spot", "pm"];
    const ordinary = buildSystemPrompt(spec, "strategy", {
      includeForecast: true,
    });
    const spent = buildSystemPrompt(spec, "strategy", {
      includeForecast: true,
      ...excluded,
    });
    expect(examples(spent)).toEqual(
      examples(ordinary).filter((type) => type !== "futures_open"),
    );
    expect(examples(spent)).toEqual([
      "futures_close",
      "futures_set_sltp",
      "spot_order",
      "spot_cancel",
      "pm_open",
    ]);
    expect(spent).toContain("Every opening action (spot_order / pm_open)");
    expect(spent).toContain("market-aware estimate, not a blinded forecast");
    expect(spent).toContain("otherwise skip PM");
    expect(spent).not.toMatch(
      /TAKE THE POSITION|Skip ONLY|ADD only if|you may ADD|act on the strongest/,
    );
    expect(spent).toContain("capacity-constrained skip is valid");
    expect(spent).toContain("Trigger rules still apply");
    expect(spent).toContain("a SHORT is inverted (TP below mark, SL above)");
    const marker = "Each action is one of:\n";
    expect(spent.split(marker)[0]).toBe(ordinary.split(marker)[0]);
  });

  it("restores unchanged available-capacity guidance and ignores futures exclusion for other venues", () => {
    const spec = parseSkill(renderFolderOfOne("a", "conservative")).spec;
    const ordinary = buildSystemPrompt(spec, "strategy");
    expect(
      buildSystemPrompt(spec, "strategy", { excludeActionTypes: [] }),
    ).toBe(ordinary);
    buildSystemPrompt(spec, "strategy", excluded);
    expect(buildSystemPrompt(spec, "strategy")).toBe(ordinary);
    expect(examples(ordinary)).toContain("futures_open");
    spec.venues = ["spot", "pm"];
    expect(buildSystemPrompt(spec, "strategy", excluded)).toBe(
      buildSystemPrompt(spec, "strategy"),
    );
  });

  it.each([false, true])(
    "flat exhausted futures keeps only other enabled entries (spot enabled: %s)",
    (withSpot) => {
      const spec = parseSkill(renderFolderOfOne("a", "conservative")).spec;
      spec.venues = withSpot ? ["futures", "spot"] : ["futures"];
      const system = buildSystemPrompt(spec, "strategy", excluded);
      const user = buildUserPrompt(baseObs(), undefined, {
        venues: spec.venues,
        ...excluded,
      });
      expect(user).not.toContain("OPEN the best available setup (futures_open");
      expect(user).not.toContain("OPEN the best available setup ()");
      expect(system).not.toContain("Every opening action (futures_open");
      if (withSpot) {
        expect(user).toContain("OPEN the best available setup (spot_order)");
        expect(system).toContain('"type":"spot_order"');
      } else {
        expect(user).toContain(
          "No entry action is available this cycle; skip.",
        );
        expect(system).not.toContain("Every opening action (");
        expect(examples(system)).toEqual(["futures_close", "futures_set_sltp"]);
      }
    },
  );
});

describe("formatPmResolutions", () => {
  it("returns nothing for an empty list (no block, no token cost)", () => {
    expect(formatPmResolutions([])).toEqual([]);
  });

  it("renders win/loss/void concisely with side + rounded pnl", () => {
    const resolutions: PmResolution[] = [
      {
        id: 1,
        eventTitle: "Will BTC top $80k?",
        side: "yes",
        status: "settled_win",
        pnlMusd: 320.6,
        stakeMusd: 25,
      },
      {
        id: 2,
        eventTitle: "ETH flips SOL by Friday?",
        side: "no",
        status: "settled_loss",
        pnlMusd: -100,
        stakeMusd: 100,
      },
      {
        id: 3,
        eventTitle: "Tie game?",
        side: "yes",
        status: "void_refunded",
        pnlMusd: undefined,
        stakeMusd: 10,
      },
    ];
    const lines = formatPmResolutions(resolutions).join("\n");
    // Reflective framing — explicitly NOT a position to manage.
    expect(lines).toMatch(/settlement feedback/i);
    expect(lines).toMatch(/learn from these/i);
    // Win: side + WON + signed pnl.
    expect(lines).toContain('"Will BTC top $80k?" — YES, WON +321 mUSD');
    // Loss: side + LOST + negative pnl.
    expect(lines).toContain('"ETH flips SOL by Friday?" — NO, LOST -100 mUSD');
    // Void: refund framing, no pnl number.
    expect(lines).toContain('"Tie game?" — YES, VOID (stake refunded)');
  });

  it("caps the rendered list at 12 items", () => {
    const many: PmResolution[] = Array.from({ length: 20 }, (_, i) => ({
      id: i,
      eventTitle: `M${i}`,
      side: "yes",
      status: "settled_win",
      pnlMusd: 1,
      stakeMusd: 10,
    }));
    const line = formatPmResolutions(many).at(-1) ?? "";
    // 12 rendered items -> 11 separators ("; ").
    expect(line.split("; ").length).toBe(12);
  });
});

describe("buildUserPrompt — settlement feedback integration", () => {
  it("shows bounded PM quality and age without promising quote approval", () => {
    const spec = parseSkill(renderFolderOfOne("a", "conservative")).spec;
    spec.venues = ["pm"];
    const obs = baseObs({
      pmMarkets: [
        {
          ref: "pm1",
          source: "polymarket",
          slug: "test",
          outcomeExternalMarketId: "yes",
          probability: 0.01,
          freshness: {
            status: "fresh",
            ageSeconds: 600,
            asOf: "2026-09-07T01:55:17.076Z",
            basis: "latest_snapshot",
          },
          quality: {
            decisionEligible: true,
            warningReasons: ["anomaly_flagged"],
            blockReasons: [],
            reasonsOmitted: true,
          },
          decisionSupport: {
            qualityTier: "medium",
            flags: { highAmbiguity: true },
          },
        },
      ],
    });
    const prompt = buildUserPrompt(obs, undefined, { venues: ["pm"] });
    const data = JSON.parse(prompt.match(/```json\n(.*)\n```/)![1]);
    expect(data.pmMarkets[0]).toMatchObject({
      prob: 0.01,
      ageSeconds: 600,
      freshnessBasis: "latest_snapshot",
      quality: { warningReasons: ["anomaly_flagged"], reasonsOmitted: true },
      decisionSupport: { flags: { highAmbiguity: true } },
    });
    const system = buildSystemPrompt(spec, "strategy");
    expect(system).toContain("NOT an execution promise");
    expect(system).toContain("NOT winning probability or forecast accuracy");
    expect(system).not.toContain("a listed market will not bounce at quote");
  });

  it("shows event-level consensus on a row when known and omits it when null or absent", () => {
    const row = {
      source: "kalshi",
      slug: "btc-120k-2026",
      outcomeExternalMarketId: "no",
      outcomeName: "No",
      probability: 0.6,
    };
    const consensus = {
      prob: 0.31,
      venues: 3,
      spreadPts: 2,
      kind: "binary" as const,
      outcome: null,
    };
    const prompt = buildUserPrompt(
      baseObs({
        pmMarkets: [
          { ...row, ref: "pm1", consensus },
          { ...row, ref: "pm2", consensus: null },
          { ...row, ref: "pm3" },
        ],
      }),
      undefined,
      { venues: ["pm"] },
    );
    const data = JSON.parse(prompt.match(/```json\n(.*)\n```/)![1]);
    // Passed through exactly as observed: a NO row is not complemented.
    expect(data.pmMarkets[0]).toMatchObject({ outcome: "No", prob: 0.6 });
    expect(data.pmMarkets[0].consensus).toEqual(consensus);
    expect(data.pmMarkets[1]).not.toHaveProperty("consensus");
    expect(data.pmMarkets[2]).not.toHaveProperty("consensus");
  });

  it("prints an event's settlement rules once, on its first row", () => {
    const rules = {
      published: true,
      text: 'Resolves "Yes" if MicroStrategy sells any Bitcoin by the date.',
      sources: ["MSTR filings"],
    };
    const row = {
      source: "polymarket",
      slug: "mstr-sells-btc",
      outcomeName: "Yes",
      probability: 0.1,
      rules,
    };
    const prompt = buildUserPrompt(
      baseObs({
        pmMarkets: [
          { ...row, ref: "pm1", outcomeExternalMarketId: "a" },
          { ...row, ref: "pm2", outcomeExternalMarketId: "b" },
          {
            ...row,
            slug: "other-event",
            ref: "pm3",
            outcomeExternalMarketId: "c",
            rules: null,
          },
        ],
      }),
      undefined,
      { venues: ["pm"] },
    );
    const data = JSON.parse(prompt.match(/```json\n(.*)\n```/)![1]);
    expect(data.pmMarkets[0].rules).toEqual(rules);
    expect(data.pmMarkets[1]).not.toHaveProperty("rules");
    expect(data.pmMarkets[2]).not.toHaveProperty("rules");
    expect(data.pmMarkets[0]).not.toHaveProperty("outcomeRule");
    expect(prompt).not.toMatch(/settle per outcome/);
  });

  it("prints each ladder row's own term and explains the template only when present", () => {
    const rules = {
      published: true,
      text: "Shutdown delays extend the expiration date.",
      scope: "per_outcome" as const,
    };
    const row = {
      source: "kalshi",
      slug: "kxcpiyoy-26sep",
      probability: 0.4,
      rules,
    };
    const prompt = buildUserPrompt(
      baseObs({
        pmMarkets: [
          {
            ...row,
            ref: "pm1",
            outcomeExternalMarketId: "KXCPIYOY-26SEP-T3.6",
            outcomeName: "Above 3.6%",
            outcomeRule: {
              primary: "If CPI increases by more than 3.6%, then Yes.",
            },
          },
          {
            ...row,
            ref: "pm2",
            outcomeExternalMarketId: "KXCPIYOY-26SEP-T3.7",
            outcomeName: "Above 3.7%",
            outcomeRule: { unknown: "rule_missing" as const },
          },
        ],
      }),
      undefined,
      { venues: ["pm"] },
    );
    const data = JSON.parse(prompt.match(/```json\n(.*)\n```/)![1]);
    expect(data.pmMarkets[0].rules).toEqual(rules);
    expect(data.pmMarkets[1]).not.toHaveProperty("rules");
    expect(data.pmMarkets[0].outcomeRule).toEqual({
      primary: "If CPI increases by more than 3.6%, then Yes.",
    });
    expect(data.pmMarkets[1].outcomeRule).toEqual({ unknown: "rule_missing" });
    expect(prompt).toMatch(/settle per outcome/);
    expect(prompt).toMatch(/outcomeRule.unknown means that outcome's exact/);
  });

  it("explains settlement rules only when PM is enabled, and a missing rule stays neutral", () => {
    const spec = parseSkill(renderFolderOfOne("a", "conservative")).spec;
    spec.venues = ["pm"];
    const withPm = buildSystemPrompt(spec, "strategy");
    expect(withPm).toMatch(/may carry `rules`/);
    expect(withPm).toMatch(
      /`published: false` means the venue publishes no rule/,
    );
    expect(withPm).toMatch(/A row without `rules` simply carries no rule text/);
    spec.venues = ["futures"];
    expect(buildSystemPrompt(spec, "strategy")).not.toMatch(/`rules`/);
  });

  it("explains consensus only when PM is enabled", () => {
    const spec = parseSkill(renderFolderOfOne("a", "conservative")).spec;
    spec.venues = ["pm"];
    const withPm = buildSystemPrompt(spec, "strategy");
    expect(withPm).toMatch(/may carry `consensus`/);
    expect(withPm).toMatch(
      /kind "binary" with outcome null prices the event's YES side/,
    );
    expect(withPm).toMatch(/no consensus means unknown, not agreement/);
    spec.venues = ["futures"];
    // The PM consensus paragraph is absent; the coin-venue sentiment caution
    // ("not current market consensus") is a different line and may appear.
    const futuresOnly = buildSystemPrompt(spec, "strategy");
    expect(futuresOnly).not.toMatch(/may carry `consensus`/);
    expect(futuresOnly).not.toMatch(/no consensus means unknown/);
  });

  it("shows the own calibration record only with PM, and explains how to use it", () => {
    const pmCalibration = {
      settled: 40,
      brierAgent: 0.28,
      brierMarket: 0.183,
      meanForecastPct: 57,
      winRatePct: 34,
      bands: [
        { fromPct: 50, toPct: 60, n: 40, meanForecastPct: 55, winRatePct: 30 },
      ],
    };
    const obs = baseObs({ pmCalibration });
    const json = (text: string) =>
      JSON.parse(text.match(/```json\n(.*)\n```/)![1]);
    expect(
      json(buildUserPrompt(obs, undefined, { venues: ["pm"] })).pmCalibration,
    ).toEqual(pmCalibration);
    expect(
      json(buildUserPrompt(obs, undefined, { venues: ["futures"] })),
    ).not.toHaveProperty("pmCalibration");
    expect(json(buildUserPrompt(baseObs()))).not.toHaveProperty(
      "pmCalibration",
    );
    const spec = parseSkill(renderFolderOfOne("a", "conservative")).spec;
    spec.venues = ["pm"];
    const system = buildSystemPrompt(spec, "strategy");
    expect(system).toMatch(/YOUR OWN settled PM forecast record/);
    expect(system).toMatch(
      /win rate below what you said in a band\), shade your forecast toward the market or skip/,
    );
    spec.venues = ["futures"];
    expect(buildSystemPrompt(spec, "strategy")).not.toMatch(/pmCalibration/);
  });

  it("omits the resolutions block when there are none", () => {
    const out = buildUserPrompt(baseObs());
    expect(out).not.toMatch(/settlement feedback/i);
  });

  it("includes the resolutions block when pmResolutions is non-empty", () => {
    const out = buildUserPrompt(
      baseObs({
        pmResolutions: [
          {
            id: 1,
            eventTitle: "Will BTC top $80k?",
            side: "yes",
            status: "settled_win",
            pnlMusd: 320,
            stakeMusd: 25,
          },
        ],
      }),
    );
    expect(out).toMatch(/Resolved since last cycle/);
    expect(out).toContain('"Will BTC top $80k?" — YES, WON +320 mUSD');
  });
});

describe("buildSystemPrompt — market-aware forecast (pm_open forecastProbability)", () => {
  const specWithPm = () => {
    const spec = parseSkill(renderFolderOfOne("a", "conservative")).spec;
    spec.venues = ["pm", "futures", "spot"];
    return spec;
  };

  it("omits the forecast field + rule by default (includeForecast off)", () => {
    const out = buildSystemPrompt(specWithPm(), "strategy");
    expect(out).not.toMatch(/forecastProbability/);
    expect(out).not.toMatch(/FORECAST RULE/);
  });

  it("adds the forecast field to pm_open + the anti-echo FORECAST RULE when includeForecast is on", () => {
    const out = buildSystemPrompt(specWithPm(), "strategy", {
      includeForecast: true,
    });
    expect(out).toMatch(/"forecastProbability":1\.\.99/);
    expect(out).toMatch(/FORECAST RULE/);
    expect(out).toContain("market-aware estimate, not a blinded forecast");
    expect(out).toContain("current market probability is already included");
    expect(out).toContain("own evidence-based probability");
    expect(out).toContain("outcome you are backing actually WINS");
    expect(out).toContain("do NOT mechanically copy or round");
    expect(out).toContain("OMIT the field rather than parroting the market");
    expect(out).toContain(
      "if it is not above what the outcome currently costs, the open is rejected",
    );
    expect(out).not.toMatch(
      /before you look|independently formed|independent view/,
    );
  });

  it("keeps the actual market probability in the same decision input", () => {
    const observation = baseObs({
      pmMarkets: [
        {
          ref: "pm1",
          source: "kalshi",
          slug: "fixture",
          outcomeExternalMarketId: "no",
          outcomeName: "No",
          probability: 0.6,
        },
      ],
    });
    const user = buildUserPrompt(observation, undefined, { venues: ["pm"] });
    const input = JSON.parse(user.match(/```json\n(.*)\n```/)![1]);
    expect(input.pmMarkets[0]).toMatchObject({
      ref: "pm1",
      outcome: "No",
      prob: 0.6,
    });
  });
});

describe("buildSystemPrompt — pm_ref escape hatch (hallucination fix)", () => {
  const specWithPm = () => {
    const spec = parseSkill(renderFolderOfOne("a", "conservative")).spec;
    spec.venues = ["pm", "futures", "spot"];
    return spec;
  };

  it("keeps the ref anti-hallucination rule: an unlisted market is a skip, never an invented ref", () => {
    const out = buildSystemPrompt(specWithPm(), "strategy");
    expect(out).toMatch(/if none fits, skip PM in one clause/i);
    // Explicitly forbids inventing/incrementing a ref and names the wasted-cycle cost.
    expect(out).toMatch(/do NOT invent, guess, or increment a ref/i);
    expect(out).toMatch(/pm_ref_unknown/);
    // Scopes the "bettable" set to THIS cycle's listed markets.
    expect(out).toMatch(
      /listed in observation\.pmMarkets THIS cycle \(pm1\.\.pmN\)/,
    );
  });

  it("keeps the pm_open action ref instruction scoped to THIS cycle's listed refs (pm1..pmN)", () => {
    const out = buildSystemPrompt(specWithPm(), "strategy");
    expect(out).toMatch(/one of the refs listed THIS cycle \(pm1\.\.pmN\)/);
  });
});

describe("rules the runner enforces for an agent that has them", () => {
  const agent = (risk: Record<string, unknown>) => {
    const { spec } = parseSkill(renderFolderOfOne("a", "conservative"));
    return { ...spec, risk: { ...spec.risk, ...risk } };
  };
  const held = {
    venue: "futures",
    id: 7,
    symbol: "BTC",
    side: "long",
    markPrice: 110,
    entryPrice: 100,
    stopLossPrice: 90,
    takeProfitPrice: 130,
  };

  it("leaves open trades alone and says so instead of asking for management", () => {
    const usual = buildSystemPrompt(agent({}), "p");
    const hold = buildSystemPrompt(agent({ holdToStopOrTarget: true }), "p");
    expect(usual).toContain("## Manage your open positions");
    expect(usual).not.toContain("OPEN TRADES RUN ON THEIR OWN");
    expect(hold).toContain("OPEN TRADES RUN ON THEIR OWN");
    expect(hold).toContain("with maxHoldMinutes 43200");
    expect(hold).not.toContain("## Manage your open positions");
    expect(hold).toContain("you do not close it or move its levels");
    expect(usual).toContain("cut if the thesis broke");
    expect(hold).not.toContain("cut if the thesis broke");
  });

  it("asks nothing about a trade that runs on its own", () => {
    const text = (openTrades?: { holdToStopOrTarget: boolean }) =>
      buildUserPrompt(
        { ...baseObs(), openPositions: [held] as never },
        undefined,
        { venues: ["futures"], ...(openTrades ? { openTrades } : {}) },
      );
    const alone = text({ holdToStopOrTarget: true });
    expect(alone).toContain(
      "Those trades run to their own stop, target or limit: propose nothing on BTC.",
    );
    expect(alone).not.toContain("## Stop-loss side of the mark");
    expect(text()).toContain("adjust protection with futures_set_sltp");
    expect(text()).toContain("## Stop-loss side of the mark");
  });

  it("says the entry conditions in words, with the coin they are measured on", () => {
    const rule = { operator: "gte", maxAgeSeconds: 1800 };
    const text = buildSystemPrompt(
      agent({
        entryPredicates: [
          { ...rule, side: "long", metric: "change7d", threshold: 3 },
          {
            ...rule,
            side: "long",
            symbol: "BTC",
            metric: "change7d",
            threshold: 0,
          },
        ],
      }),
      "p",
    );
    expect(text).toContain(
      "long only when change7d >= 3% and BTC change7d >= 0%",
    );
    expect(buildSystemPrompt(agent({}), "p")).not.toContain(
      "Binding crypto entry conditions",
    );
  });
});

describe("entries the runner has already checked", () => {
  const long = [{ side: "long", metric: "brokeRecentHigh", is: true }];
  const both = [...long, { side: "short", metric: "brokeRecentLow", is: true }];
  const system = (entryPredicates: unknown[]) => {
    const { spec } = parseSkill(renderFolderOfOne("a", "conservative"));
    return buildSystemPrompt(
      {
        ...spec,
        data: { indicatorRange: "1M" },
        risk: { ...spec.risk, entryPredicates: entryPredicates as never },
      },
      "p",
    );
  };

  it("tells the model what a complete setup is and that nothing else opens", () => {
    expect(system(both)).toContain(
      "come from the last closed 1-hour candle. A setup of kind",
    );
    expect(system(both)).toContain("No other coin can be opened.");
    expect(system(long)).toContain(
      "On the long side no other coin can be opened.",
    );
    const change = {
      side: "long",
      metric: "change24h",
      operator: "gte",
      threshold: 0,
      maxAgeSeconds: 1800,
    };
    expect(system([change])).not.toContain("entry_rule");
  });

  // The general text sends a contrarian against the flag. This flag already
  // names the side of the agent's own rule.
  it("never tells an agent to fade or rank its own complete setups", () => {
    const fade = "if you are a contrarian / mean-reversion trader, FADE it";
    expect(system(both)).not.toContain(fade);
    expect(system(both)).toContain(
      "take that side as it stands: never fade it",
    );
    expect(system(both)).toContain("from the top down, while slots and margin");
    // One free side keeps the general rules for its flags, and the exception.
    expect(system(long)).toContain(fade);
    expect(system(long)).toContain("your own rule in `bias`: never fade it.");
  });

  const candidate = {
    symbol: "ETH",
    side: "short" as const,
    price: 200,
    stopLossPrice: 212,
    stopPct: 6,
    takeProfitPrice: 163.2,
    note: "rsi14 66.0",
  };
  const user = (
    candidates: (typeof candidate)[],
    whole = true,
    over: Partial<Observation> = {},
  ) =>
    buildUserPrompt(
      baseObs({
        watch: [
          {
            symbol: "ETH",
            coinId: "1027",
            priceUsd: 200,
            indicators: { atr14: 2 },
          },
        ] as never,
        ...over,
      }),
      undefined,
      {
        venues: ["futures"],
        stopFloor: { minStopDistanceAtr: 6 },
        entryRule: { candidates, whole },
      },
    );

  it("prints the prices of each entry in place of the general stop limits", () => {
    const text = user([candidate]);
    expect(text).toContain(
      "- ETH short at 200: stopLossPrice 212 or higher (6% away), takeProfitPrice 163.2 or lower. Measured: rsi14 66.0",
    );
    expect(text).toContain("No other coin can be opened this cycle.");
    expect(text).toContain("OPEN what your rules allow (futures_open)");
    expect(text).not.toContain("STOP LIMITS");
    // With one free side the other coins keep their limits.
    const half = user([candidate], false);
    expect(half).toContain("STOP LIMITS");
    expect(half).not.toContain("No other coin can be opened");
  });

  it("says plainly when nothing is complete", () => {
    expect(user([])).toContain("ENTRY CANDIDATES: none.");
    expect(user([], false)).not.toContain("ENTRY CANDIDATES");
    // A coin without a usable perpetual reference is no candidate either.
    expect(user([candidate], true, { restingCoins: ["ETH"] })).toContain(
      "ENTRY CANDIDATES: none.",
    );
  });
});

describe("buildSystemPrompt: honest PM bar (no invented edge, no bet pressure)", () => {
  const specWithPm = () => {
    const spec = parseSkill(renderFolderOfOne("a", "conservative")).spec;
    spec.venues = ["pm", "futures", "spot"];
    return spec;
  };
  const pmBar = (out: string) =>
    out.split("\n").find((line) => line.startsWith("- PM BAR:")) ?? "";

  it("drops the claimed information edge and the REQUIRED bet scan", () => {
    const out = buildSystemPrompt(specWithPm(), "strategy");
    const bar = pmBar(out);
    expect(bar).not.toBe("");
    expect(out).not.toMatch(/genuine information edge/i);
    expect(out).not.toMatch(/SHARPEST PM EDGE/);
    expect(bar).not.toContain("REQUIRED");
    expect(out).not.toMatch(/REQUIRED that you scan/);
    expect(out).not.toMatch(/mistake to avoid/i);
  });

  it("states the market already prices public data and that skipping PM is never a failure", () => {
    const bar = pmBar(buildSystemPrompt(specWithPm(), "strategy"));
    expect(bar).toMatch(/market price already reflects the same public prices/);
    expect(bar).toMatch(
      /short-dated price markets are usually efficiently priced/,
    );
    expect(bar).toMatch(/differs from the market's `prob` by more than costs/);
    expect(bar).toMatch(/name the specific reason/);
    expect(bar).toMatch(
      /Skipping PM is always a valid outcome and is never a failure/,
    );
  });

  it("no longer pushes PM bets from a futures cap, an empty setups list, news or settlement wins", () => {
    const spec = specWithPm();
    spec.capabilities = ["indicators", "news"];
    const out = buildSystemPrompt(spec, "strategy");
    expect(out).not.toMatch(/PIVOT to pm_open/);
    expect(out).toMatch(/A futures cap is not a reason to bet PM/);
    expect(out).not.toMatch(/BEFORE you skip, check observation\.pmMarkets/);
    expect(out).toMatch(
      /an empty setups list is not a reason to open a PM bet/,
    );
    expect(out).not.toMatch(/exactly the kind of mispricing edge to act on/);
    const feedback = formatPmResolutions([
      { id: 1, eventTitle: "x", side: "yes", status: "settled_win" },
    ]).join("\n");
    expect(feedback).not.toMatch(/lean into that edge/i);
    expect(feedback).toMatch(/not on a single win or loss/);
  });

  it("leaves the futures decisive-trader persona text in place", () => {
    const out = buildSystemPrompt(specWithPm(), "strategy");
    expect(out).toContain(
      "## How to act — a decisive trader in character, not a bystander",
    );
  });
});

describe("prompt venue scoping", () => {
  const futuresOnlySpec = () => {
    const spec = parseSkill(renderFolderOfOne("a", "conservative")).spec;
    spec.venues = ["futures"];
    spec.capabilities = ["indicators", "news", "universe_scan"];
    return spec;
  };

  it("removes every prediction-market instruction from a futures-only system prompt", () => {
    const out = buildSystemPrompt(futuresOnlySpec(), "strategy", {
      includeForecast: true,
    });

    expect(out).toContain('"type":"futures_open"');
    expect(out).toContain("tradable symbols (futures)");
    expect(out).not.toContain("spot_order");
    expect(out).not.toContain("spot + futures");
    expect(out).not.toMatch(/prediction markets/i);
    expect(out).not.toContain("pm_open");
    expect(out).not.toContain("observation.pmMarkets");
    expect(out).not.toContain("PM stake");
    expect(out).not.toContain("FORECAST RULE");
    expect(out).not.toContain("real volume");
    expect(out).toContain("recent20 high with EMA20 above EMA50");
  });

  it("removes disabled PM positions, markets and actions from the cycle prompt", () => {
    const out = buildUserPrompt(baseObs(), undefined, {
      venues: ["futures"],
    });

    expect(out).toContain("futures_open");
    expect(out).not.toContain("pm_open");
    expect(out).not.toContain("pmPositions");
    expect(out).not.toContain("pmMarkets");
    expect(out).not.toMatch(/prediction-market/i);
  });

  it("preserves PM guidance and observation blocks when PM is enabled", () => {
    const spec = futuresOnlySpec();
    spec.venues = ["futures", "pm"];
    const system = buildSystemPrompt(spec, "strategy", {
      includeForecast: true,
    });
    const user = buildUserPrompt(baseObs(), undefined, {
      venues: spec.venues,
    });

    expect(system).toMatch(/prediction markets are a FIRST-CLASS venue/i);
    expect(system).toContain("pm_open");
    expect(system).toContain("FORECAST RULE");
    expect(user).toContain("pm_open");
    expect(user).toContain('"pmMarkets"');
  });
});

describe("buildSystemPrompt — universe_scan vs watchlist caps line (contradiction fix)", () => {
  const spec = () => parseSkill(renderFolderOfOne("a", "conservative")).spec;

  it("without universe_scan the caps line says the watchlist is the whole set", () => {
    const s = spec();
    s.capabilities = ["indicators"];
    const out = buildSystemPrompt(s, "strategy");
    expect(out).toMatch(/watchlist \(futures use ONLY these\)/);
    expect(out).not.toMatch(/discovered: true/);
  });

  it("with universe_scan the caps line itself admits discovered entries — the hard-caps section must never contradict the universe-scan section", () => {
    const s = spec();
    s.capabilities = ["indicators", "universe_scan"];
    const out = buildSystemPrompt(s, "strategy");
    // The old unconditional "use ONLY these" line made cap-obedient models
    // refuse every discovered candidate (caps header says proposing outside
    // a cap wastes the cycle) — the capability was silently neutered.
    expect(out).not.toMatch(/use ONLY these/);
    expect(out).toMatch(
      /tradable symbols \(futures\): your watchlist .* PLUS this cycle's watch entries marked `discovered: true`/,
    );
    // The universe-scan guidance section still renders alongside.
    expect(out).toMatch(/## Universe scan \(discovered movers\)/);
  });
});

describe("PM entry floor in the hard caps", () => {
  it("renders the floor only when configured and only for PM venues", () => {
    const spec = parseSkill(renderFolderOfOne("a", "conservative")).spec;
    const pmSpec = {
      ...spec,
      venues: ["pm"] as ("spot" | "futures" | "pm")[],
      risk: { ...spec.risk, pmMinEntryProbabilityPct: 20 },
    };
    const text = buildSystemPrompt(pmSpec, "strategy");
    expect(text).toContain("PM ENTRY FLOOR");
    expect(text).toContain("below 20 points is REJECTED");
    // The rows print `prob` as 0..1, so the floor is given in that unit too.
    expect(text).toContain("the floor is a `prob` of 0.20");
    expect(
      buildSystemPrompt(
        { ...pmSpec, risk: { ...spec.risk, pmMinEntryProbabilityPct: 5 } },
        "strategy",
      ),
    ).toContain("the floor is a `prob` of 0.05");
    expect(
      buildSystemPrompt(pmSpec, "strategy", { promptV1: true }),
    ).not.toContain("the floor is a `prob`");
    expect(
      buildSystemPrompt({ ...pmSpec, risk: spec.risk }, "strategy"),
    ).not.toContain("PM ENTRY FLOOR");
    expect(
      buildSystemPrompt({ ...pmSpec, venues: ["futures"] }, "strategy"),
    ).not.toContain("PM ENTRY FLOOR");
  });
});

describe("futuresCapacity context (max_positions / open_margin_exceeds_cap waste)", () => {
  const spec = () => {
    const parsed = parseSkill(renderFolderOfOne("a", "conservative")).spec;
    parsed.venues = ["futures"];
    parsed.risk.maxConcurrentPositions = 3;
    parsed.limits.maxOpenMarginMusd = 300;
    return parsed;
  };
  const held = (n: number, marginMusd = 50) =>
    Array.from({ length: n }, (_, i) => ({
      venue: "futures" as const,
      id: i + 1,
      symbol: `C${i}`,
      side: "long" as const,
      status: "open",
      marginMusd,
    }));
  const dataOf = (prompt: string) =>
    JSON.parse(prompt.match(/```json\n(.*)\n```/)![1]);

  it("counts slots and margin exactly as the validator does", () => {
    expect(
      buildFuturesCapacity(spec(), { openPositions: held(2, 60.5) } as any),
    ).toEqual({
      version: "coinrithm.futures-capacity.v1",
      openPositions: 2,
      maxPositions: 3,
      slotsLeft: 1,
      openMarginMusd: 121,
      maxOpenMarginMusd: 300,
      marginHeadroomMusd: 179,
    });
    expect(
      buildFuturesCapacity(spec(), { openPositions: held(4, 100) } as any),
    ).toMatchObject({ slotsLeft: 0, marginHeadroomMusd: 0 });
  });

  it("with every slot used, says plainly that no futures_open can pass", () => {
    const obs = baseObs({ openPositions: held(3) as any });
    const prompt = buildUserPrompt(obs, undefined, {
      venues: ["futures"],
      futuresCapacity: buildFuturesCapacity(spec(), obs),
    });
    expect(dataOf(prompt).futuresCapacity).toMatchObject({
      openPositions: 3,
      maxPositions: 3,
      slotsLeft: 0,
    });
    expect(prompt).toContain(
      "All 3 futures position slots are in use: propose NO futures_open this cycle",
    );
  });

  it("with slots free but margin at the cap, names the margin cap instead", () => {
    const obs = baseObs({ openPositions: held(2, 150) as any });
    const prompt = buildUserPrompt(obs, undefined, {
      venues: ["futures"],
      futuresCapacity: buildFuturesCapacity(spec(), obs),
    });
    expect(prompt).toContain("Futures margin is at its cap");
    expect(prompt).not.toContain("position slots are in use");
  });

  it("room left: the numbers only, no steer; futures off: nothing at all", () => {
    const obs = baseObs({ openPositions: held(1) as any });
    const roomy = buildUserPrompt(obs, undefined, {
      venues: ["futures"],
      futuresCapacity: buildFuturesCapacity(spec(), obs),
    });
    expect(dataOf(roomy).futuresCapacity.slotsLeft).toBe(2);
    // The numbers are a pre-cycle snapshot: several actions spend them together.
    expect(roomy).toContain(
      "Multiple opens/adds in one decision share slotsLeft and marginHeadroomMusd.",
    );
    expect(roomy).not.toContain("propose NO futures_open");
    const pmOnly = buildUserPrompt(obs, undefined, {
      venues: ["pm"],
      futuresCapacity: buildFuturesCapacity(spec(), obs),
    });
    expect(pmOnly).not.toContain("futuresCapacity");
  });
});

describe("the agent's objective reaches the prompt (Studio audit)", () => {
  const spec = () => parseSkill(renderFolderOfOne("a", "conservative")).spec;

  it.each(Object.keys(OBJECTIVE_GUIDANCE))(
    "states %s as trade-off guidance under the hard caps",
    (primary) => {
      const s = spec();
      s.objective = { ...(s.objective ?? {}), primary } as typeof s.objective;
      const text = buildSystemPrompt(s, "strategy");
      expect(text).toContain("## Your objective");
      expect(text).toContain(
        OBJECTIVE_GUIDANCE[primary as keyof typeof OBJECTIVE_GUIDANCE],
      );
      expect(text).toContain("it never overrides a hard cap");
      // The objective sits after the strategy and before the hard caps.
      expect(text.indexOf("## Your objective")).toBeGreaterThan(
        text.indexOf("## Your strategy"),
      );
      expect(text.indexOf("## Your objective")).toBeLessThan(
        text.indexOf("## Hard caps"),
      );
    },
  );

  it("says nothing for an absent or unknown objective", () => {
    const s = spec();
    s.objective = undefined;
    expect(buildSystemPrompt(s, "strategy")).not.toContain("## Your objective");
    expect(
      objectiveLine({ objective: { primary: "moonshot" } } as never),
    ).toBeNull();
  });
});

// Live 2026-10-08: agents resubmitted the same refused futures_set_sltp every
// cycle (one position 48 times in 24 h) because nothing told them why it failed.
describe("rejection feedback", () => {
  const refused = {
    action: {
      type: "futures_set_sltp" as const,
      positionId: 19321,
      stopLossPrice: 0.0085,
    },
    accepted: false,
    code: "stop_loss_not_above_mark",
    reason:
      "position 19321: short effective stop 0.0085 must be above\nobserved mark 0.00859",
  };
  const accepted = {
    action: { type: "futures_close" as const, positionId: 7 },
    accepted: true,
  };

  it("keeps only refused actions, on one line, capped", () => {
    expect(lastRejectionsOf([accepted], "t1")).toBeUndefined();
    const out = lastRejectionsOf(
      [accepted, refused, ...Array.from({ length: 6 }, () => refused)],
      "t1",
    )!;
    expect(out).toHaveLength(5);
    expect(out[0]).toEqual({
      at: "t1",
      action:
        "futures_set_sltp pos#19321 (stopLossPrice 0.0085, takeProfitPrice unchanged)",
      code: "stop_loss_not_above_mark",
      reason:
        "position 19321: short effective stop 0.0085 must be above observed mark 0.00859",
    });
  });

  it("shows the last decision's refusals in the next prompt and ignores malformed state", () => {
    const text = buildUserPrompt(baseObs(), undefined, {
      lastRejections: [
        ...lastRejectionsOf([refused], "t1")!,
        { at: "t1", action: 5, code: "" } as never,
      ],
    });
    expect(text).toContain("REJECTED actions");
    expect(text).toContain(
      "- futures_set_sltp pos#19321 (stopLossPrice 0.0085, takeProfitPrice unchanged): stop_loss_not_above_mark - position 19321",
    );
    expect(text.match(/^- .*stop_loss_not_above_mark/gm)).toHaveLength(1);
    expect(buildUserPrompt(baseObs())).not.toContain("REJECTED actions");
    expect(
      buildUserPrompt(baseObs(), undefined, {
        lastRejections: { invalid: true } as never,
      }),
    ).not.toContain("REJECTED actions");
  });
});

describe("stop-loss side of the mark for open futures positions", () => {
  it("states the observed-mark side and where an entry-price stop falls", () => {
    const lines = stopBoundLines([
      {
        id: 1,
        symbol: "BTC",
        side: "short",
        markPrice: 82921.67893205975,
        entryPrice: 82000,
      },
      {
        id: 2,
        symbol: "ETH",
        side: "short",
        markPrice: 2400,
        entryPrice: 2500,
      },
      { id: 3, symbol: "ZEC", side: "long", markPrice: 90, entryPrice: 100 },
    ] as never);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain(
      "observed mark 82921.67893205975; a new stopLossPrice must be ABOVE it",
    );
    expect(lines[0]).toContain("entry price 82000 is on the wrong side");
    expect(lines[1]).toContain("entry price 2500 is on the allowed side");
    expect(lines[2]).toContain("must be BELOW it");
    expect(lines[2]).toContain("entry price 100 is on the wrong side");
  });
  it("never claims validity beyond the mark constraint", () => {
    // Long mark 110, entry 100, liquidation 80, retained TP 105: the mark side
    // is fine for an entry stop, but the TP check still decides the action.
    const [line] = stopBoundLines([
      {
        id: 5,
        side: "long",
        markPrice: 110,
        entryPrice: 100,
        liquidationPrice: 80,
        takeProfitPrice: 105,
      },
    ] as never);
    expect(line).toContain(
      "entry price 100 is on the allowed side of the mark",
    );
    expect(line).not.toMatch(/valid|profit|breakeven/i);
  });
  it("prints unrounded prices and applies the validator epsilon", () => {
    const [long, short] = stopBoundLines([
      { id: 6, side: "long", markPrice: 100.000000005, entryPrice: 100 },
      { id: 7, side: "short", markPrice: 100.000000005, entryPrice: 100 },
    ] as never);
    expect(long).toContain("observed mark 100.000000005");
    expect(long).toContain("entry price 100 is on the wrong side");
    expect(short).toContain("entry price 100 is on the wrong side");
  });
  it("prints how close the agent's own minimum distance lets it move", () => {
    const long = {
      venue: "futures",
      id: 5,
      symbol: "BTC",
      side: "long",
      markPrice: 110,
      entryPrice: 100,
      stopLossPrice: 90,
      takeProfitPrice: 130,
    };
    const short = {
      ...long,
      side: "short",
      stopLossPrice: 130,
      takeProfitPrice: 90,
    };
    const watch = [{ symbol: "BTC", coinId: "1", indicators: { atr14: 1 } }];
    const lines = (
      positions: unknown[],
      over: Parameters<typeof stopBoundLines>[1] = {},
    ) =>
      stopBoundLines(positions as never, {
        stopFloor: { minStopDistanceAtr: 6 },
        watch: watch as never,
        ...over,
      });
    // 6 x 1 below 110 is 104 and above it 116.
    expect(lines([long])[0]).toContain(
      "To move it closer than 90, stay at 104 or lower (minimum stop distance).",
    );
    expect(lines([short])[0]).toContain(
      "To move it closer than 130, stay at 116 or higher (minimum stop distance).",
    );
    expect(lines([long], { watch: [] })[0]).toContain(
      "Its stop 90 can only move further away now.",
    );
    const hold = { openTrades: { holdToStopOrTarget: true } };
    expect(lines([long], hold)).toEqual([]);
    expect(lines([{ ...long, takeProfitPrice: null }], hold)).toHaveLength(1);
  });
  it("skips positions without a usable mark or side", () => {
    expect(
      stopBoundLines([
        { id: 1, side: "short" },
        { id: 2, side: "short", markPrice: 0 },
        { id: 3, side: "sideways", markPrice: 10 },
      ] as never),
    ).toEqual([]);
  });
  it("omits the entry note without an entry price", () => {
    const [line] = stopBoundLines([
      { id: 9, side: "long", markPrice: 10 },
    ] as never);
    expect(line).toContain("must be BELOW it");
    expect(line).not.toContain("entry");
  });
});
