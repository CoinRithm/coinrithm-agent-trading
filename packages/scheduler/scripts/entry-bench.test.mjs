import test from "node:test";
import assert from "node:assert/strict";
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
    fundingBps: j === 80 ? 1 : 0,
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
    (r) => (r.phase = "observed"),
  ]) {
    const [rows, bars] = fixture();
    alter(rows[0]);
    const r = await evaluate(rows, bars, cfg);
    assert.equal(r.all.pairs, 0);
    assert.equal(r.all.meanBps.net, null);
  }
});
test("incomplete or missing paths, funding, spread and prior windows are counted", async () => {
  for (const [edit, key] of [
    [(a) => a.pop(), "control_incomplete_path"],
    [(a) => a.splice(70, 1), "entry_incomplete_path"],
    [(a) => (a[70].fundingBps = null), "entry_missing_funding"],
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
test("different agents, regimes, coin IDs or configurations never match", async () => {
  for (const edit of [
    (r) => (r.agent = 102),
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
test("real CLI with synthetic files writes aggregates only and cannot echo malformed input", async () => {
  const fs = await import("node:fs/promises"),
    os = await import("node:os"),
    path = await import("node:path"),
    { spawnSync } = await import("node:child_process"),
    { fileURLToPath } = await import("node:url");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "entry-test-"));
  const [cycles, ticks] = fixture(),
    files = ["cycles.jsonl", "ticks.jsonl"].map((x) => path.join(dir, x));
  try {
    for (const [i, rows] of [cycles, ticks].entries())
      await fs.writeFile(
        files[i],
        rows.map((x) => JSON.stringify(x)).join("\n") + "\n",
      );
    const cli = fileURLToPath(import.meta.resolve("./entry-bench.mjs"));
    const run = () =>
      spawnSync("node", [cli, JSON.stringify(cfg), ...files], {
        encoding: "utf8",
      });
    const result = run();
    assert.equal(result.status, 0);
    assert.equal(JSON.parse(result.stdout).all.pairs, 1);
    await fs.writeFile(files[0], "{bad-input-private-marker");
    const invalid = run();
    assert.equal(invalid.status, 1);
    assert.equal(invalid.stdout, "");
    assert(!invalid.stderr.includes("private-marker"));
  } finally {
    for (const f of files) await fs.rm(f, { force: true });
    await fs.rmdir(dir);
  }
});
