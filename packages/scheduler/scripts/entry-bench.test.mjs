import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { evaluate } from "./entry-bench.mjs";

const min = 60000,
  day = 1440 * min,
  base = Date.parse("2026-12-01T10:00:00Z");
const iso = (t) => new Date(t).toISOString();
const cfg = {
  agents: [101, 102, 103, 104, 105],
  start: "2026-12-01T00:00:00Z",
  end: "2026-12-24T00:00:00Z",
  mode: "tune",
  horizonMinutes: 60,
  delaySeconds: 5,
  feeBps: 5,
  slippageBps: 2,
};
const asset = { symbol: "BTC", coinId: "1" };
function cycle(i, side = "long") {
  const t = base + day * i;
  return {
    cycle: String(i + 1),
    agent: 101,
    route: 1,
    house: true,
    ts: iso(t + 15000),
    asOf: iso(t),
    version: "coinrithm.decision-input.v1",
    projection: "coinrithm.decision-input-projection.v3",
    visibility: "private",
    completeness: "partial",
    config: "sha256:" + "a".repeat(64),
    phase: "decision_input",
    outcome: "returned",
    decision: side ? "act" : "skip",
    called: true,
    failed: false,
    watch: [{ ...asset, status: "fresh", price: 100, at: iso(t - 2000) }],
    actions: side
      ? [
          {
            kind: "futures_open",
            symbol: "BTC",
            side,
            accepted: true,
            executed: true,
            replayed: false,
            fillCoinId: asset.coinId,
          },
        ]
      : [],
  };
}
function tape(i, gain = 0) {
  return Array.from({ length: 122 }, (_, j) => ({
    ...asset,
    t: iso(base + day * i + (j - 60) * min),
    market: "perpetual",
    mid: j === 121 ? 100 + gain : 100,
    spreadBps: 4,
    fundingRateBps: j === 80 ? 1 : 0,
    fundingMarkUsd: j === 80 ? 100 : null,
  }));
}
function fixture() {
  return [
    [cycle(0), cycle(1, null)],
    [...tape(0, 1), ...tape(1, 0)],
  ];
}
test("a time-matched long includes both fills, spread, funding and no-trade baseline", async () => {
  const r = await evaluate(...fixture(), cfg);
  assert.equal(r.all.pairs, 1);
  assert.deepEqual(
    r.byRosterSlot.map((s) => s.pairs),
    [1, 0, 0, 0, 0],
  );
  const m = r.all.meanBps;
  assert.equal(m.gross, 100);
  assert.equal(m.fees, 10.05);
  assert.equal(m.spread, 4.02);
  assert.equal(m.slippage, 4.02);
  assert.equal(m.funding, 1);
  assert.equal(m.net, 80.91);
  assert.equal(m.controlNet, -19);
  assert.equal(m.delta, 99.91);
  assert.equal(m.vsLong, 0);
  assert.equal(r.assumptions.flatBps, 0);
  assert.equal(r.all.descriptivePairedDayInterval95, null);
  assert(!JSON.stringify(r).includes("sha256:"));
});
test("short pays inverse funding and compares against buying in the same period", async () => {
  const [rows, bars] = fixture();
  rows[0] = cycle(0, "short");
  const r = await evaluate(rows, bars, cfg);
  assert.equal(r.short.meanBps.net, -117.09);
  assert.equal(r.short.meanBps.longNet, 80.91);
  assert.equal(r.short.meanBps.funding, -1);
});
test("one settlement charges each overlapping window at its own entry notional", async () => {
  const first = cycle(0);
  const later = { ...cycle(0), cycle: "2", agent: 102 };
  for (const key of ["ts", "asOf"])
    later[key] = iso(Date.parse(later[key]) + min);
  later.watch[0].at = later.asOf;
  const bars = tape(0);
  bars.push({ ...bars.at(-1), t: iso(base + 62 * min) });
  bars[62].mid = 125;
  bars.at(-1).mid = 125;
  for (const bar of bars) {
    bar.fundingRateBps = 0;
    bar.spreadBps = 0;
  }
  Object.assign(bars[80], { fundingRateBps: 10, fundingMarkUsd: 150 });
  const r = await evaluate([first, later], bars, {
    ...cfg,
    feeBps: 0,
    slippageBps: 0,
  });
  assert.equal(r.byRosterSlot[0].entryCoverage.scored.meanBps.net, -15);
  assert.equal(r.byRosterSlot[1].entryCoverage.scored.meanBps.net, -12);
});
test("unpriced settlements stay missing and legacy nonzero funding is never read as a rate", async () => {
  for (const mark of [null, 0, -1, "100", undefined]) {
    const [rows, bars] = fixture();
    Object.assign(bars[80], { fundingRateBps: 1, fundingMarkUsd: mark });
    const r = await evaluate(rows, bars, cfg);
    assert.deepEqual(r.entryCoverage.unavailable, { missing_funding_mark: 1 });
  }
  const [rows, bars] = fixture();
  bars[80].fundingBps = 1;
  await assert.rejects(evaluate(rows, bars, cfg), /legacy funding/);
});
test("house eligibility and input integrity fail closed", async () => {
  for (const patch of [
    { house: false },
    { agent: 106 },
    { visibility: "public" },
    { projection: "v999" },
    { ts: "2026-12-17T00:00:00Z" },
    { ts: "2026-12-01" },
  ]) {
    await assert.rejects(evaluate([{ ...cycle(0), ...patch }], [], cfg));
  }
  await assert.rejects(evaluate([cycle(0), cycle(0)], [], cfg), /duplicate/);
  await assert.rejects(evaluate([cycle(0)], tape(17), cfg), /holdout/);
  await assert.rejects(
    evaluate([cycle(0)], tape(0), { ...cfg, mode: "holdout" }),
  );
  await assert.rejects(
    evaluate([cycle(0)], tape(0), { ...cfg, feeBps: undefined }),
  );
  await assert.rejects(
    evaluate([cycle(0)], [...tape(0), ...tape(0)], cfg),
    /duplicate/,
  );
});
test("rejected, replayed, missing, stale, future and ambiguous evidence never fabricates a pair", async () => {
  for (const alter of [
    (r) => (r.actions[0].accepted = false),
    (r) => (r.actions[0].replayed = true),
    (r) => (r.actions[0].executed = false),
    (r) => (r.watch[0].ageSeconds = 210),
    (r) => (r.watch = []),
    (r) => r.watch.push(r.watch[0]),
    (r) => (r.watch[0].status = "lagging"),
    (r) => (r.watch[0].at = iso(base + 60000)),
    (r) => (r.watch[0].at = iso(base - 180000)),
    (r) => (r.called = false),
    (r) => (r.outcome = "runtime_error"),
    (r) => (r.config = null),
    (r) => (r.route = null),
    (r) => (r.phase = "observed"),
  ]) {
    const [rows, bars] = fixture();
    alter(rows[0]);
    const r = await evaluate(rows, bars, cfg);
    assert.equal(r.all.pairs, 0);
    assert.equal(r.all.meanBps.net, null);
  }
});
test("open evidence accounts for each plan once and never mixes in skips", async () => {
  const edits = [
    () => {},
    (r) => (r.actions[0].replayed = true),
    (r) => (r.watch = []),
    (r) => Object.assign(r, { watch: [], truncated: true }),
    (r) => r.watch.push(r.watch[0]),
    (r) => (r.actions[0].side = "unknown"),
    (r) => (r.actions[0].fillCoinId = "2"),
    (r) => (r.watch[0].price = 0),
    (r) => (r.watch[0].status = "lagging"),
    (r) => (r.watch[0].ageSeconds = 121),
    (r) => (r.watch[0].at = null),
    (r) => (r.watch[0].at = iso(Date.parse(r.asOf) + 1)),
    (r) => (r.watch[0].at = iso(Date.parse(r.asOf) - 120001)),
  ];
  const rows = edits.map((edit, i) => {
    const r = cycle(i);
    edit(r);
    return r;
  });
  const skip = cycle(13, null);
  skip.watch[0].status = "lagging";
  const r = await evaluate([...rows, skip], tape(0), cfg);
  assert.deepEqual(r.openEvidence, {
    eligible: 1,
    not_fresh_fill: 1,
    missing_watch: 1,
    missing_watch_truncated: 1,
    duplicate_watch: 1,
    invalid_side: 1,
    unverified_fill: 1,
    invalid_asset: 1,
    status_not_fresh: 1,
    invalid_age: 1,
    missing_or_invalid_time: 1,
    future_time: 1,
    stale_time: 1,
  });
  assert.equal(r.exclusions.unverified_price_time, 6);
  assert.equal(r.openEvidence.eligible, r.entryCoverage.eligible);
  assert.equal(
    Object.values(r.openEvidence).reduce((a, b) => a + b),
    r.stats.plannedOpens,
  );
});
test("only verified fresh fills reach any timing comparison", async () => {
  for (const [data, config] of [
    [fixture, cfg],
    [hours, hourly],
  ]) {
    for (const patch of [
      { replayed: true },
      { replayed: null },
      { replayed: undefined },
      { replayed: "false" },
      { fillCoinId: undefined },
      { fillCoinId: null },
      { fillCoinId: "2" },
    ]) {
      const [rows, bars] = data();
      Object.assign(rows[0].actions[0], patch);
      const r = await evaluate(rows, bars, config);
      const reason = "replayed" in patch ? "not_fresh_fill" : "unverified_fill";
      assert.equal(r.exclusions[reason], 1);
      assert.equal(r.stats.executedOpens ?? 0, 0);
      assert.equal(r.entryCoverage.eligible, 0);
      assert.equal(r.randomTime.entryCoverage.eligible, 0);
      assert.equal(r.all.pairs, 0);
    }
  }
});
test("incomplete or missing paths, funding, spread and prior windows are counted", async () => {
  for (const [edit, key] of [
    [(a) => a.pop(), "control_incomplete_path"],
    [(a) => a.splice(70, 1), "entry_incomplete_path"],
    [(a) => (a[70].fundingRateBps = null), "entry_missing_funding"],
    [(a) => (a[61].spreadBps = null), "entry_missing_spread"],
    [(a) => a.shift(), "open_no_prior_path"],
  ]) {
    const [rows, bars] = fixture();
    edit(bars);
    const r = await evaluate(rows, bars, cfg);
    assert.equal(r.all.pairs, 0);
    assert.equal(r.exclusions[key], 1);
  }
});
test("the newest seven days remain sealed and delayed outcomes crossing the boundary are purged", async () => {
  const r = await evaluate([cycle(15)], [], { ...cfg, horizonMinutes: 1440 });
  assert.equal(r.exclusions.purged_boundary, 1);
  const delayed = await evaluate(...fixture(), { ...cfg, delaySeconds: 60 });
  assert.equal(delayed.exclusions.entry_incomplete_path, 1);
});
test("different agents, model routes, regimes, coin IDs or configurations never match", async () => {
  for (const edit of [
    (r) => (r.agent = 102),
    (r) => (r.route = 2),
    (r) => (r.config = "sha256:" + "b".repeat(64)),
    (r, b) => (b[125].mid = 80),
    (r) => (r.watch[0].coinId = "2"),
  ]) {
    const [rows, bars] = fixture();
    edit(rows[1], bars);
    assert.equal((await evaluate(rows, bars, cfg)).all.pairs, 0);
  }
});
test("no control reuse, no substitution, deterministic paired day intervals", async () => {
  const rows = [],
    bars = [];
  for (let i = 0; i < 11; i++) {
    rows.push(cycle(i, i % 2 ? null : "long"));
    bars.push(...tape(i, i / 10));
  }
  const r = await evaluate(rows, bars, cfg);
  assert.equal(r.all.pairs, 5);
  assert.equal(r.exclusions.no_matched_skip, 1);
  assert.equal(r.all.descriptivePairedDayInterval95.length, 2);
  assert.deepEqual(r, await evaluate(rows.reverse(), bars.reverse(), cfg));
});
test("a profitable matched subset cannot hide an unmatched losing entry", async () => {
  const [rows, bars] = fixture();
  const original = await evaluate(rows, bars, cfg);
  const r = await evaluate([...rows, cycle(2)], [...bars, ...tape(2, -3)], cfg);
  assert.deepEqual(r.all, original.all);
  assert.equal(r.all.meanBps.net, 80.91);
  const c = r.entryCoverage;
  assert.equal(c.eligible, 2);
  assert.equal(c.scored.entries, 2);
  assert.equal(c.scored.entryUtcDays, 2);
  assert.equal(c.scored.meanBps.net, -118.91);
  assert.equal(c.outsidePairs.entries, 1);
  assert.equal(c.outsidePairs.meanBps.net, -318.73);
  assert.deepEqual(c.outsideReasons, { no_matched_skip: 1 });
  assert.deepEqual(c, r.byRosterSlot[0].entryCoverage);
  assert.equal(r.byRosterSlot[1].entryCoverage.scored.meanBps.net, null);
});
test("missing own outcomes stay unknown and lost controls never erase valid returns", async () => {
  const [rows, bars] = fixture();
  bars.pop();
  const r = await evaluate(rows, bars, cfg);
  assert.equal(r.all.pairs, 0);
  assert.equal(r.all.meanBps.delta, null);
  assert.equal(r.entryCoverage.scored.meanBps.net, 80.91);
  assert.deepEqual(r.entryCoverage.outsideReasons, {
    control_incomplete_path: 1,
  });
  bars[75].fundingRateBps = null;
  const lost = await evaluate(
    [...rows, { ...cycle(3), agent: 102 }],
    bars,
    cfg,
  );
  assert.deepEqual(lost.entryCoverage.unavailable, {
    missing_funding: 1,
    incomplete_path: 1,
  });
  assert.equal(lost.entryCoverage.eligible, 2);
  assert.equal(lost.entryCoverage.scored.entries, 0);
  assert.equal(lost.entryCoverage.outsidePairs.meanBps.net, null);
  assert.deepEqual(lost.entryCoverage.outsideReasons, {});
});
async function withExports(options, data, check) {
  const fs = await import("node:fs/promises"),
    os = await import("node:os"),
    path = await import("node:path"),
    { spawnSync } = await import("node:child_process"),
    { fileURLToPath } = await import("node:url");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "entry-test-"));
  const files = ["cycles.jsonl", "ticks.jsonl"].map((x) => path.join(dir, x));
  const serialize = (rows) =>
    rows.map((x) => JSON.stringify(x)).join("\n") + "\n";
  const exports = data.map((rows, i) => [
    ...rows,
    {
      entryExport: i === 0 ? "cycles" : (options.market ?? "perpetual"),
      ...(i === 0 ? { fillEvidence: "position-v1" } : {}),
      rows: rows.length,
      start: options.start.replace("Z", "+00:00"),
      end: options.end.replace("Z", "+00:00"),
    },
  ]);
  try {
    const cli = fileURLToPath(import.meta.resolve("./entry-bench.mjs"));
    const run = async (change) => {
      const inputs = globalThis.structuredClone(exports);
      change?.(inputs);
      for (const [i, rows] of inputs.entries())
        await fs.writeFile(
          files[i],
          typeof rows === "string" ? rows : serialize(rows),
        );
      return spawnSync("node", [cli, JSON.stringify(options), ...files], {
        encoding: "utf8",
      });
    };
    await check(
      run,
      exports.map((rows) =>
        createHash("sha256").update(serialize(rows)).digest("hex"),
      ),
    );
  } finally {
    for (const f of files) await fs.rm(f, { force: true });
    await fs.rmdir(dir);
  }
}

test("CLI checks counts for both markets and cannot echo malformed input", async () => {
  for (const [options, data] of [
    [cfg, fixture()],
    [hourly, hours()],
  ]) {
    await withExports(options, data, async (run, [cycles, prices]) => {
      const result = await run();
      assert.equal(result.status, 0);
      const report = JSON.parse(result.stdout);
      assert.deepEqual(report.exportSha256, {
        cycles,
        [options.market ?? "perpetual"]: prices,
      });
      if (options === cfg) {
        assert.equal(report.method, "house-entry-timing-v2");
        const old = await run((inputs) => {
          inputs[1][80].fundingBps = 1;
          delete inputs[1][80].fundingRateBps;
        });
        assert.equal(old.status, 1);
        assert.equal(old.stdout, "");
      }
      assert.equal(report.all.pairs, 1);
      assert.deepEqual(report.exportRows, {
        cycles: 2,
        [options.market ?? "perpetual"]: data[1].length,
      });
      assert(!result.stdout.includes("sha256:"));
      for (const version of [undefined, "unknown"]) {
        const old = await run((inputs) => {
          inputs[0].at(-1).fillEvidence = version;
        });
        assert.equal(old.status, 1);
        assert.equal(old.stdout, "");
      }
      const invalid = await run(
        (inputs) => (inputs[0] = "{bad-input-private-marker"),
      );
      assert.equal(invalid.status, 1);
      assert.equal(invalid.stdout, "");
      assert(!invalid.stderr.includes("private-marker"));
    });
  }
});

test("pinned exports reject revised rows even when both footers still match", async () => {
  const options = { ...cfg };
  await withExports(options, fixture(), async (run) => {
    const first = await run();
    assert.equal(first.status, 0);
    const pin = JSON.parse(first.stdout).exportSha256;
    assert.match(pin.cycles, /^[a-f0-9]{64}$/);
    assert.match(pin.perpetual, /^[a-f0-9]{64}$/);
    options.expectedExportSha256 = pin;
    assert.equal((await run()).stdout, first.stdout);
    for (const change of [
      ([cycles]) => (cycles[0].route = 2),
      ([, bars]) => (bars.at(-2).mid = 73),
      ([, bars]) => {
        bars.shift();
        bars.at(-1).rows--;
      },
    ]) {
      const replay = await run(change);
      assert.equal(replay.status, 1);
      assert.equal(replay.stdout, "");
      assert(!replay.stderr.includes(pin.cycles));
    }
    for (const invalid of [
      null,
      {},
      { cycles: pin.cycles },
      { ...pin, other: 1 },
    ]) {
      options.expectedExportSha256 = invalid;
      const replay = await run();
      assert.equal(replay.status, 1);
      assert.equal(replay.stdout, "");
    }
  });
});

test("CLI withholds a misleading profit when the final losing entry or its price goes missing", async () => {
  const [cycles, ticks] = fixture();
  cycles.push(cycle(2));
  ticks.push(...tape(2, -4));
  await withExports(cfg, [cycles, ticks], async (run) => {
    const full = await run();
    assert.equal(full.status, 0);
    assert.equal(
      JSON.parse(full.stdout).entryCoverage.scored.meanBps.net,
      -168.865,
    );
    for (const change of [
      (x) => x.splice(-2),
      (x) => x.splice(-2, 1),
      (x) => x.pop(),
      (x) => x.push(x[0]),
      (x) => x.push(x.at(-1)),
      (x) => (x.at(-1).start = "2026-11-30T00:00:00Z"),
      (x) => (x.at(-1).end = "2026-12-25T00:00:00Z"),
      (x) => (x.at(-1).entryExport = "paper-hourly"),
      (x) => x.splice(0, x.length, { ...x.at(-1), rows: 0 }),
    ]) {
      for (const i of [0, 1]) {
        const partial = await run((inputs) => change(inputs[i]));
        assert.equal(partial.status, 1);
        assert.equal(partial.stdout, "");
        assert.match(partial.stderr, /export footers/);
      }
    }
  });
});

const hourly = {
  agents: cfg.agents,
  start: cfg.start,
  end: cfg.end,
  mode: "tune",
  market: "paper-hourly",
  horizonMinutes: 240,
  delaySeconds: 5,
};
function hourTape(i, move = 0) {
  return Array.from({ length: 31 }, (_, j) => ({
    ...asset,
    market: "paper-hourly",
    volumeMissingVenues: 0,
    t: iso(base + day * i + (j - 25) * 60 * min),
    openUsd: j === 30 ? 100 + move : 100,
  }));
}
function hours() {
  return [
    [cycle(0, "short"), cycle(2, null)],
    [...hourTape(0, -2), ...hourTape(2, 1)],
  ];
}

// Four fills before midnight allow exactly one non-overlapping alternative
// for a one-step trade at either end. No skips or volatility history.
function clockCase(isHourly, slot = 0, side = "long") {
  const step = isHourly ? 60 * min : min;
  const start = Date.parse("2026-12-02T00:00:00Z") - 5 * step;
  const options = {
    ...(isHourly ? hourly : cfg),
    start: iso(start),
    end: "2026-12-09T00:00:00Z",
    horizonMinutes: step / min,
  };
  const r = cycle(0, side);
  const at = start + slot * step;
  r.ts = iso(at + 15000);
  r.asOf = iso(at);
  r.watch[0].at = iso(at);
  const bars = [100, 101, 100, 98].map((price, j) => ({
    ...asset,
    t: iso(start + (j + 1) * step),
    ...(isHourly
      ? { market: "paper-hourly", openUsd: price, volumeMissingVenues: 0 }
      : {
          market: "perpetual",
          mid: price,
          spreadBps: 4,
          fundingRateBps: j === 3 ? 3 : 1,
          fundingMarkUsd: 100,
        }),
  }));
  return [[r], bars, options];
}

test("random time scores the same side and both fills even without model skips", async () => {
  const r = await evaluate(...clockCase(false));
  assert.equal(r.all.pairs, 0);
  const c = r.randomTime;
  assert.equal(c.all.pairs, 1);
  assert.equal(c.controlUtcDays, 1);
  assert.equal(c.all.meanBps.net, 80.91);
  assert.equal(c.all.meanBps.controlNet, -220.82);
  assert.equal(c.all.meanBps.delta, 301.73);
  assert.deepEqual(
    c.byRosterSlot.map((x) => x.pairs),
    [1, 0, 0, 0, 0],
  );
  assert.equal(c.entryCoverage.outsidePairs.entries, 0);
  const short = (await evaluate(...clockCase(false, 2, "short"))).randomTime.all
    .meanBps;
  assert.equal(short.net, 185.18);
  assert.equal(short.controlNet, -117.09);
  assert.equal(short.delta, 302.27);
});

test("funding at exit uses the settlement mark for shorts, the long alternative and the clock control", async () => {
  const [rows, bars, options] = clockCase(false, 0, "short");
  // The opening boundary belongs to the previous exposure.
  bars[0].fundingRateBps = 100;
  Object.assign(bars[1], { fundingRateBps: 10, fundingMarkUsd: 120 });
  Object.assign(bars[3], { fundingRateBps: -10, fundingMarkUsd: 80 });
  const r = await evaluate(rows, bars, {
    ...options,
    feeBps: 0,
    slippageBps: 0,
  });
  const m = r.randomTime.all.meanBps;
  assert.equal(m.funding, -12);
  assert.equal(m.net, -92.02); // -100 direction - 4.02 round-trip spread + 12 funding
  assert.equal(m.longNet, 83.98);
  assert.equal(m.controlNet, 188.04);
  bars[3].fundingMarkUsd = null;
  const missing = await evaluate(rows, bars, options);
  assert.equal(
    missing.randomTime.entryCoverage.outsideReasons
      .control_missing_funding_mark,
    1,
  );
});

test("hourly random controls stay directional and neither overlap nor enter the holdout", async () => {
  const c = (await evaluate(...clockCase(true, 2, "short"))).randomTime;
  assert.equal(c.all.meanBps.delta, 300);
  assert.equal(c.all.meanBps.controlGross, -100);
  assert.doesNotMatch(JSON.stringify(c), /net|fees|funding|slippage|spread/i);
  for (const isHourly of [true, false]) {
    const r = (await evaluate(...clockCase(isHourly, 1))).randomTime;
    assert.equal(r.all.pairs, 0);
    assert.deepEqual(r.entryCoverage.outsideReasons, {
      no_nonoverlapping_time: 1,
    });
    assert.equal(r.entryCoverage.scored.entries, 1);
  }
});

test("random control failures and own gaps are separate and do not change the matched baseline", async () => {
  for (const isHourly of [false, true]) {
    const [rows, bars, options] = clockCase(isHourly);
    const before = await evaluate(rows, bars, options);
    const missing = await evaluate(rows, bars.slice(0, 3), options);
    assert.deepEqual(before.all, missing.all);
    assert.deepEqual(before.entryCoverage, missing.entryCoverage);
    assert.equal(missing.randomTime.all.meanBps.delta, null);
    assert.deepEqual(missing.randomTime.entryCoverage.outsideReasons, {
      control_incomplete_path: 1,
    });
    const own = await evaluate(rows, bars.slice(1), options);
    assert.deepEqual(own.randomTime.entryCoverage.unavailable, {
      incomplete_path: 1,
    });
    assert.equal(own.randomTime.entryCoverage.outsidePairs.entries, 0);
    bars[3][isHourly ? "volumeMissingVenues" : "fundingRateBps"] = null;
    const bad = await evaluate(rows, bars, options);
    const expected = isHourly
      ? "control_uncertain_coverage"
      : "control_missing_funding";
    assert.deepEqual(bad.randomTime.entryCoverage.outsideReasons, {
      [expected]: 1,
    });
  }
});

test("random time uses the same draw across cohorts and never redraws a missing price", async () => {
  const [rows, bars, options] = clockCase(false);
  const t = Date.parse(options.start);
  options.start = iso(t - 90 * min);
  const earlier = Array.from({ length: 90 }, (_, j) => ({
    ...bars[0],
    t: iso(t - (89 - j) * min),
    mid: 90 + j,
  }));
  const full = [...earlier, ...bars];
  Object.assign(rows[0], {
    enabled: true,
    flat: true,
    cashPositive: true,
    riskAvailable: true,
    budgetDay: "2026-12-01",
  });
  const extra = { ...rows[0], cycle: "200", agent: 102, flat: false };
  const broad = await evaluate([extra, ...rows], full, options);
  const focused = await evaluate([...rows, extra], [...full].reverse(), {
    ...options,
    cohort: "flat-start",
  });
  assert.equal(focused.randomTime.all.pairs, 1);
  assert.deepEqual(
    focused.randomTime.byRosterSlot[0],
    broad.randomTime.byRosterSlot[0],
  );
  const picked = focused.randomTime.all.meanBps.controlGross;
  const i = earlier.findIndex(
    (b, j) =>
      j < earlier.length - 1 && Number((10000 / b.mid).toFixed(5)) === picked,
  );
  assert(i >= 0);
  const missing = await evaluate(
    rows,
    full.filter((b) => b !== earlier[i]),
    options,
  );
  assert.equal(missing.randomTime.all.pairs, 0);
  assert.deepEqual(missing.randomTime.entryCoverage.outsideReasons, {
    control_incomplete_path: 1,
  });
});
function fourDays(spreadBps) {
  return Array.from({ length: 4 * 1440 }, (_, i) => ({
    ...asset,
    t: iso(Date.parse(cfg.start) + min * i),
    market: "perpetual",
    mid: 100,
    spreadBps,
    fundingRateBps: 0,
  }));
}

test("repeated exposure to a winning window can reverse the equal-window result", async () => {
  const options = {
    ...cfg,
    end: "2026-12-12T00:00:00Z",
    feeBps: 0,
    slippageBps: 0,
  };
  const rows = [
    cycle(0),
    cycle(1, null),
    { ...cycle(0), cycle: "21", agent: 102 },
    { ...cycle(1, null), cycle: "22", agent: 102 },
    cycle(2),
    cycle(3, null),
  ];
  const bars = fourDays(0);
  const exit =
    (base - Date.parse(cfg.start)) / min + 1 + options.horizonMinutes;
  bars[exit].mid = 102;
  bars[exit + 2 * 1440].mid = 97;
  const { sameEntries } = await evaluate(rows, bars, options);
  assert.equal(sameEntries.all.coverage.both, 3);
  assert.equal(sameEntries.all.meanBps.actual, 33.33333);
  const equal = sameEntries.all.equalWindows;
  assert.equal(equal.windows, 2);
  assert.equal(equal.repeatedWindows, 1);
  assert.equal(equal.maxFills, 2);
  assert.equal(equal.meanBps.actual, -50);
  assert.equal(equal.meanBps.vsMatchedSkip, -50);
  assert.equal(equal.meanBps.vsRandomTime, -50);
  assert.equal(sameEntries.byRosterSlot[0].equalWindows.meanBps.actual, -50);
  assert.equal(sameEntries.byRosterSlot[1].equalWindows.meanBps.actual, 200);
  assert.equal(sameEntries.byRosterSlot[2].equalWindows.windows, 0);
  assert.equal(sameEntries.byRosterSlot[2].equalWindows.maxFills, 0);
  assert.equal(sameEntries.byRosterSlot[2].equalWindows.meanBps.actual, null);
});

test("opposing sides share a market window but distinct assets do not", async () => {
  const rows = [cycle(0), cycle(1, null)];
  for (const [i, side] of ["short", null, "long", null].entries()) {
    const r = cycle(i % 2, side);
    r.cycle = String(10 + i);
    r.agent = i < 2 ? 102 : 103;
    if (i >= 2) {
      r.watch[0].coinId = "2";
      if (side) r.actions[0].fillCoinId = "2";
    }
    rows.push(r);
  }
  const bars = fourDays(0);
  const other = bars.map((b) => ({ ...b, coinId: "2" }));
  const exit = (base - Date.parse(cfg.start)) / min + 1 + cfg.horizonMinutes;
  bars[exit].mid = 102;
  other[exit].mid = 101;
  const { sameEntries } = await evaluate(rows, [...bars, ...other], {
    ...cfg,
    end: "2026-12-12T00:00:00Z",
    feeBps: 0,
    slippageBps: 0,
  });
  const equal = sameEntries.all.equalWindows;
  assert.equal(equal.windows, 2);
  assert.equal(equal.meanBps.actual, 50);
  assert.equal(equal.meanBps.long, 150);
  assert.equal(equal.meanBps.vsLong, -100);
});

test("the same entries can lose to both alternatives when the broader clock result is positive", async () => {
  const options = {
    ...cfg,
    end: "2026-12-12T00:00:00Z",
    feeBps: 0,
    slippageBps: 0,
  };
  const rows = [cycle(0), cycle(1, null), { ...cycle(2), route: 2 }];
  const bars = fourDays(0);
  const exitMinute =
    (base - Date.parse(cfg.start)) / min + 1 + options.horizonMinutes;
  bars[exitMinute].mid = 99;
  bars[exitMinute + 2 * 1440].mid = 103;
  const r = await evaluate(rows, bars, options);
  assert.equal(r.randomTime.all.meanBps.delta, 100);
  assert.equal(r.all.meanBps.delta, -100);
  const shared = r.sameEntries.all;
  assert.deepEqual(shared.coverage, {
    both: 1,
    skipOnly: 0,
    randomOnly: 1,
    neither: 0,
  });
  assert.equal(shared.entryUtcDays, 1);
  assert.equal(shared.equalWindows.windows, 1);
  assert.deepEqual(shared.equalWindows.meanBps, shared.meanBps);
  assert.deepEqual(shared.meanBps, {
    actual: -100,
    cash: 0,
    long: -100,
    matchedSkip: 0,
    randomTime: 0,
    vsLong: 0,
    vsMatchedSkip: -100,
    vsRandomTime: -100,
  });
  assert.deepEqual(r.sameEntries.byRosterSlot[0], shared);
  assert.equal(r.sameEntries.byRosterSlot[1].meanBps.actual, null);
  // Two fills on one cycle get only one skip. Joining by cycle would count both.
  rows[0].actions.push({ ...rows[0].actions[0] });
  const repeated = await evaluate(rows, bars, options);
  assert.equal(repeated.sameEntries.all.coverage.both, 1);
  assert.equal(repeated.sameEntries.all.coverage.randomOnly, 2);
});

test("the intersection compares net returns with costs and separates missing controls from missing entries", async () => {
  const [rows, bars] = fixture();
  const r = await evaluate([...rows, cycle(3, "short")], bars, cfg);
  assert.deepEqual(r.sameEntries.all.coverage, {
    both: 0,
    skipOnly: 1,
    randomOnly: 0,
    neither: 0,
  });
  assert.ok(Object.values(r.sameEntries.all.meanBps).every((x) => x === null));
  assert.equal(r.entryCoverage.unavailable.incomplete_path, 1);
  const gaps = await evaluate(rows, bars.slice(0, 122), cfg);
  assert.equal(gaps.sameEntries.all.coverage.neither, 1);
  const full = fourDays(4);
  for (const bar of bars)
    full[(Date.parse(bar.t) - Date.parse(cfg.start)) / min] = bar;
  const scored = await evaluate(rows, full, {
    ...cfg,
    end: "2026-12-12T00:00:00Z",
  });
  assert.equal(scored.sameEntries.all.meanBps.actual, 80.91);
  assert.equal(scored.sameEntries.all.meanBps.matchedSkip, -19);
  assert.equal(scored.sameEntries.all.meanBps.randomTime, -18);
  assert.equal(scored.sameEntries.all.meanBps.vsRandomTime, 98.91);
  assert.equal(scored.sameEntries.basis, "net");
});

test("hourly overlap uses the same short and long windows and leaks no row identifiers", async () => {
  const [rows, bars] = hours();
  const full = Array.from({ length: 6 * 24 }, (_, i) => ({
    ...asset,
    market: "paper-hourly",
    volumeMissingVenues: 0,
    openUsd: 100,
    t: iso(Date.parse(cfg.start) + (i - 24) * 60 * min),
  }));
  for (const bar of bars)
    full[24 + (Date.parse(bar.t) - Date.parse(cfg.start)) / (60 * min)] = bar;
  const options = { ...hourly, end: "2026-12-13T00:00:00Z" };
  await withExports(options, [rows, full], async (run) => {
    const result = await run();
    assert.equal(result.status, 0);
    const shared = JSON.parse(result.stdout).sameEntries;
    assert.equal(shared.basis, "gross direction only");
    assert.equal(shared.all.coverage.both, 1);
    assert.equal(shared.all.meanBps.actual, 200);
    assert.equal(shared.all.meanBps.vsLong, 400);
    assert.equal(shared.all.meanBps.vsMatchedSkip, 300);
    assert.deepEqual(shared.all.equalWindows.meanBps, shared.all.meanBps);
    assert.doesNotMatch(
      JSON.stringify(shared),
      /net|fees|funding|slippage|spread|sha256:|BTC|cycle|agent/i,
    );
  });
});

test("hourly timing compares direction at the next open without claiming net returns", async () => {
  const [rows, bars] = hours();
  bars[25].openUsd = 800; // current hour does not enter volatility or the entry price
  const r = await evaluate(rows, bars, hourly);
  assert.equal(r.method, "house-hourly-direction-v1");
  assert.equal(r.all.pairs, 1);
  assert.deepEqual(r.short.meanBps, {
    gross: 200,
    controlGross: -100,
    delta: 300,
    longGross: -200,
    vsLongGross: 400,
  });
  assert.equal(r.long.meanBps.gross, null);
  assert.doesNotMatch(JSON.stringify(r), /net|fees|funding|slippage|spread/i);
  assert.deepEqual(r, await evaluate(rows.reverse(), bars.reverse(), hourly));
});
test("directional coverage does not require a matching history or reopen the holdout", async () => {
  const [rows, bars] = hours();
  bars.shift();
  const r = await evaluate(
    [...rows, cycle(15), { ...cycle(6), failed: true }],
    bars,
    { ...hourly, horizonMinutes: 13 * 60 },
  );
  assert.equal(r.exclusions.purged_boundary, 1);
  assert.equal(r.entryCoverage.eligible, 1);
  assert.deepEqual(r.entryCoverage.unavailable, { incomplete_path: 1 });
  const h = await evaluate(rows, bars, hourly);
  assert.equal(h.all.pairs, 0);
  assert.equal(h.entryCoverage.outsidePairs.meanBps.gross, 200);
  assert.deepEqual(h.entryCoverage.outsideReasons, { open_no_prior_path: 1 });
  assert.doesNotMatch(JSON.stringify(h), /net|fees|funding|slippage|spread/i);
});
test("hourly direction rejects costs, invalid horizons, mixed markets and holdout bars", async () => {
  for (const patch of [
    { feeBps: 0 },
    { slippageBps: 1 },
    { horizonMinutes: 90 },
    { market: "spot" },
  ])
    await assert.rejects(evaluate(...hours(), { ...hourly, ...patch }));
  const [rows, bars] = hours();
  for (const extra of [
    tape(0)[0],
    bars[0],
    { ...bars[0], t: iso(base + min) },
    { ...bars[0], openUsd: 0 },
    { ...bars[0], t: iso(base + 17 * day) },
  ])
    await assert.rejects(evaluate(rows, [...bars, extra], hourly));
  await assert.rejects(evaluate(rows, bars, cfg));
});
test("hourly windows require every prior and outcome observation plus known volume coverage", async () => {
  for (const [alter, reason] of [
    [(a) => a.shift(), "open_no_prior_path"],
    [(a) => (a[24].volumeMissingVenues = null), "open_no_prior_path"],
    [(a) => (a[26].volumeMissingVenues = 1), "entry_uncertain_coverage"],
    [(a) => delete a[61].volumeMissingVenues, "control_uncertain_coverage"],
    [(a) => a.splice(27, 1), "entry_incomplete_path"],
    [(a) => a.pop(), "control_incomplete_path"],
  ]) {
    const [rows, bars] = hours();
    alter(bars);
    const r = await evaluate(rows, bars, hourly);
    assert.equal(r.all.pairs, 0);
    assert.equal(r.exclusions[reason], 1);
  }
});
test("hourly latency rolls forward at the exact boundary and purges the first hidden exit", async () => {
  const [rows, bars] = hours();
  rows[0].ts = iso(base + 60 * min - 5000);
  rows[0].asOf = rows[0].ts;
  rows[0].watch[0].at = rows[0].ts;
  const r = await evaluate(rows, bars, hourly);
  assert.equal(r.exclusions.entry_incomplete_path, 1);
  const purged = await evaluate([cycle(15)], [], {
    ...hourly,
    horizonMinutes: 13 * 60,
  });
  assert.equal(purged.exclusions.purged_boundary, 1);
});

test("flat-start comparison rejects constrained skips, missing evidence and mixed-action cycles", async () => {
  for (const [data, config] of [
    [fixture, cfg],
    [hours, hourly],
  ]) {
    const [rows, bars] = data();
    const settings = { ...config, cohort: "flat-start" };
    assert.equal(
      (await evaluate(rows, bars, settings)).exclusions.unverified_capacity,
      2,
    );
    for (const r of rows)
      Object.assign(r, {
        cashPositive: true,
        flat: true,
        riskAvailable: true,
        enabled: true,
        budgetDay: r.asOf.slice(0, 10),
      });
    const clean = await evaluate(rows, bars, settings);
    assert.equal(clean.stats.flatStartCycles, 2);
    assert.equal(clean.all.pairs, 1);
    for (const [change, code] of [
      [{ enabled: false }, "disabled"],
      [{ cashPositive: false }, "no_cash"],
      [{ flat: false }, "already_in_market"],
      [{ flat: null }, "unverified_capacity"],
      [{ riskAvailable: false }, "daily_cap"],
      [{ budgetDay: "2000-01-01" }, "unverified_capacity"],
    ]) {
      for (const index of [0, 1]) {
        const sample = rows.map((r, i) =>
          i === index ? { ...r, ...change } : r,
        );
        const result = await evaluate(sample, bars, settings);
        assert.equal(result.exclusions[code], 1);
        assert.equal(result.all.pairs, 0);
        assert.equal((await evaluate(sample, bars, config)).all.pairs, 1);
      }
    }
    rows[0].actions.push({ kind: "futures_close" });
    assert.equal(
      (await evaluate(rows, bars, settings)).exclusions.multiple_actions,
      1,
    );
    await assert.rejects(evaluate(rows, bars, { ...settings, cohort: "flat" }));
  }
});
