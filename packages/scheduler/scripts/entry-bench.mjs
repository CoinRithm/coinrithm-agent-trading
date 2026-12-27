// Offline, private, house-only timing diagnostic. No network, model or trading client.
import { createReadStream } from "node:fs";
import { createHash } from "node:crypto";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import process from "node:process";

const minute = 60000,
  hour = 60 * minute,
  day = 24 * hour;
const valid = Number.isFinite;
const positive = (x) => valid(x) && x > 0;
function timestamp(s) {
  if (
    typeof s !== "string" ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+]00:00)$/.test(s)
  )
    return NaN;
  const t = Date.parse(s);
  return valid(t) && new Date(t).toISOString().slice(0, 19) === s.slice(0, 19)
    ? t
    : NaN;
}
const average = (a) =>
  a.length ? a.reduce((s, x) => s + x, 0) / a.length : null;
const round = (x) => (valid(x) ? Number(x.toFixed(5)) : null);
const coinKey = (r) => JSON.stringify([r.coinId, r.symbol]);
const validCoin = (r) =>
  [r.coinId, r.symbol].every(
    (x) => typeof x === "string" && /^[a-zA-Z0-9._-]{1,32}$/.test(x),
  );
function check(ok, code) {
  if (!ok) throw new Error(code);
}
function count(obj, key) {
  obj[key] = (obj[key] ?? 0) + 1;
}
function random(seed) {
  let state = seed >>> 0;
  return (n) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state * n) / 4294967296);
  };
}
// A matched subset can select on profitability. Keep the unpaired returns
// separate from timing deltas, and never estimate a missing control.
function entryCoverage(rows, hourly) {
  const unavailable = {},
    outsideReasons = {},
    scored = [],
    outside = [];
  for (const r of rows) {
    if (typeof r.result === "string") {
      count(unavailable, r.result);
      continue;
    }
    scored.push(r);
    if (r.reason) {
      count(outsideReasons, r.reason);
      outside.push(r);
    }
  }
  function describe(items) {
    const meanBps = {};
    for (const key of hourly
      ? ["gross", "longGross", "vsLongGross"]
      : ["gross", "net", "longNet", "vsLong", "doubleFrictionNet"])
      meanBps[key] = round(average(items.map((r) => r.result[key])));
    return {
      entries: items.length,
      entryUtcDays: new Set(items.map((r) => Math.floor(r.t / day))).size,
      meanBps,
    };
  }
  return {
    eligible: rows.length,
    unavailable,
    scored: describe(scored),
    outsidePairs: describe(outside),
    outsideReasons,
  };
}
function summary(pairs, hourly) {
  const byDay = new Map();
  for (const p of pairs) {
    const k = Math.floor(p.t / day);
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k).push(p.delta);
  }
  const clusters = [...byDay.values()],
    pick = random(74635);
  const boot = [];
  if (clusters.length >= 5) {
    for (let i = 0; i < 1000; i++) {
      let total = 0,
        n = 0;
      for (let j = 0; j < clusters.length; j++) {
        const block = clusters[pick(clusters.length)];
        for (const delta of block) {
          total += delta;
          n++;
        }
      }
      boot.push(total / n);
    }
    boot.sort((a, b) => a - b);
  }
  const means = {};
  for (const k of hourly
    ? ["gross", "controlGross", "delta", "longGross", "vsLongGross"]
    : [
        "gross",
        "net",
        "controlGross",
        "controlNet",
        "delta",
        "longNet",
        "vsLong",
        "fees",
        "spread",
        "slippage",
        "funding",
        "doubleFrictionNet",
      ])
    means[k] = round(average(pairs.map((p) => p[k])));
  return {
    pairs: pairs.length,
    entryUtcDays: clusters.length,
    meanBps: means,
    descriptivePairedDayInterval95: boot.length
      ? [round(boot[25]), round(boot[974])]
      : null,
  };
}

// Choose a grid time independently of which price paths survived or which
// decisions the agent skipped. Both endpoints must avoid the actual window.
const clockSeed = 74634;
function clockWindow(r, first, cutoff, step) {
  const duration = r.exit - r.entry;
  const last = cutoff - step - duration;
  const before = Math.max(0, (r.entry - duration - first) / step);
  const after = Math.max(0, (last - r.exit) / step);
  if (!before && !after) return null;
  // Drawing once per observation keeps shared entries identical across cohorts
  // and input orderings, even when one cohort excludes other decisions.
  const draw =
    createHash("sha256")
      .update(JSON.stringify([clockSeed, r.cycle, r.coin, r.side]))
      .digest()
      .readUInt32BE(0) / 4294967296;
  const i = Math.floor(draw * (before + after));
  const entry =
    i < before ? first + i * step : r.exit + (i - before + 1) * step;
  return { entry, exit: entry + duration };
}

function pair(r, a, b, hourly) {
  return {
    ...a,
    agent: r.agent,
    t: r.entry,
    side: r.side,
    controlGross: b.gross,
    ...(hourly
      ? { delta: a.gross - b.gross }
      : { controlNet: b.net, delta: a.net - b.net }),
  };
}

// Compare both alternatives on the very same fills. Keep one row per open,
// since a cycle can place several orders but use a given skip only once.
function sharedSample(rows, hourly) {
  const coverage = { both: 0, skipOnly: 0, randomOnly: 0, neither: 0 };
  const days = new Set();
  const common = [];
  const windows = new Map();
  for (const { t, result, skip, clock, coin } of rows) {
    if (typeof result === "string") continue;
    if (!skip || !clock) {
      count(coverage, skip ? "skipOnly" : clock ? "randomOnly" : "neither");
      continue;
    }
    coverage.both++;
    days.add(Math.floor(t / day));
    const actual = hourly ? result.gross : result.net;
    const long = hourly ? result.longGross : result.longNet;
    const matchedSkip = hourly ? skip.gross : skip.net;
    const randomTime = hourly ? clock.gross : clock.net;
    const comparison = {
      actual,
      cash: 0,
      long,
      matchedSkip,
      randomTime,
      vsLong: actual - long,
      vsMatchedSkip: actual - matchedSkip,
      vsRandomTime: actual - randomTime,
    };
    common.push(comparison);
    // The horizon is fixed per run. Both sides see the same market move.
    const key = JSON.stringify([coin, t]);
    if (!windows.has(key)) windows.set(key, []);
    windows.get(key).push(comparison);
  }
  const meanBps = {};
  const groups = [...windows.values()];
  const equalWindows = {
    windows: groups.length,
    repeatedWindows: groups.filter((g) => g.length > 1).length,
    maxFills: groups.reduce((max, g) => Math.max(max, g.length), 0),
    meanBps: {},
  };
  for (const key of [
    "actual",
    "cash",
    "long",
    "matchedSkip",
    "randomTime",
    "vsLong",
    "vsMatchedSkip",
    "vsRandomTime",
  ]) {
    meanBps[key] = round(average(common.map((r) => r[key])));
    equalWindows.meanBps[key] = round(
      average(groups.map((g) => average(g.map((r) => r[key])))),
    );
  }
  return { coverage, entryUtcDays: days.size, meanBps, equalWindows };
}

function clockComparison(outcomes, tapes, measure, cfg, hourly) {
  const pairs = [],
    coverage = [],
    days = new Set();
  // Skip matching groups paired entries first. Restore day order for resampling.
  for (const { trade, result, agent, t, skip } of [...outcomes].sort(
    (a, b) => a.t - b.t,
  )) {
    const window = trade.clock;
    let clock;
    let reason = null;
    if (typeof result !== "string") {
      if (!window) reason = "no_nonoverlapping_time";
      else {
        const control = measure(tapes.get(trade.coin), window, trade.side, cfg);
        if (typeof control === "string") reason = "control_" + control;
        else {
          clock = control;
          pairs.push(pair(trade, result, control, hourly));
          days.add(Math.floor(window.entry / day));
        }
      }
    }
    coverage.push({ agent, t, coin: trade.coin, result, reason, skip, clock });
  }
  return {
    sameEntries: {
      basis: hourly ? "gross direction only" : "net",
      all: sharedSample(coverage, hourly),
      byRosterSlot: cfg.agents.map((agent) =>
        sharedSample(
          coverage.filter((r) => r.agent === agent),
          hourly,
        ),
      ),
    },
    randomTime: {
      seed: clockSeed,
      controlUtcDays: days.size,
      entryCoverage: entryCoverage(coverage, hourly),
      all: summary(pairs, hourly),
      byRosterSlot: rosterSummaries(cfg.agents, pairs, coverage, hourly),
    },
  };
}

function rosterSummaries(agents, pairs, outcomes, hourly) {
  return agents.map((agent) => ({
    ...summary(
      pairs.filter((p) => p.agent === agent),
      hourly,
    ),
    entryCoverage: entryCoverage(
      outcomes.filter((r) => r.agent === agent),
      hourly,
    ),
  }));
}

// Requiring a value in every minute makes missing funding coverage distinct
// from a verified minute without a funding event. The same venue settlement
// can fall in windows with different entry prices. Convert its cash payment
// to bps of this window's entry notional, positive when longs pay.
function score(tape, trade, side, cfg) {
  const first = tape.get(trade.entry),
    last = tape.get(trade.exit);
  let funding = 0;
  for (let t = trade.entry; t <= trade.exit; t += minute) {
    const bar = tape.get(t);
    if (!bar) return "incomplete_path";
    if (t > trade.entry) {
      if (!valid(bar.fundingRateBps)) return "missing_funding";
      if (bar.fundingRateBps !== 0) {
        if (!positive(bar.fundingMarkUsd)) return "missing_funding_mark";
        funding += bar.fundingRateBps * (bar.fundingMarkUsd / first.mid);
      }
    }
  }
  if (![first, last].every((b) => valid(b.spreadBps) && b.spreadBps >= 0))
    return "missing_spread";
  const ratio = last.mid / first.mid;
  const gross = side * 10000 * (ratio - 1);
  const fees = cfg.feeBps * (1 + ratio);
  const spread = (first.spreadBps + last.spreadBps * ratio) / 2;
  const slippage = cfg.slippageBps * (1 + ratio);
  const friction = fees + spread + slippage;
  const net = gross - friction - side * funding;
  const longNet = side * gross - friction - funding;
  return {
    gross,
    net,
    longNet,
    vsLong: net - longNet,
    fees,
    spread,
    slippage,
    funding: side * funding,
    doubleFrictionNet: net - friction,
  };
}

// Paper reference only. Hourly rollups may use a later first tick, so
// never use the still-forming observation hour to match on volatility.
function directional(tape, trade, side) {
  for (let t = trade.entry; t <= trade.exit; t += hour) {
    const bar = tape.get(t);
    if (!bar) return "incomplete_path";
    if (bar.volumeMissingVenues !== 0) return "uncertain_coverage";
  }
  const longGross =
    10000 * (tape.get(trade.exit).mid / tape.get(trade.entry).mid - 1);
  const gross = side * longGross;
  return { gross, longGross, vsLongGross: gross - longGross };
}

function volatility(tape, at, hourly) {
  let sum = 0;
  const step = hourly ? hour : minute;
  const t = Math.floor(at / step) * step - (hourly ? hour : 0);
  for (let i = 0; i < (hourly ? 24 : 60); i++) {
    const a = tape?.get(t - i * step),
      b = tape?.get(t - (i + 1) * step);
    if (
      !a ||
      !b ||
      (hourly && (a.volumeMissingVenues !== 0 || b.volumeMissingVenues !== 0))
    )
      return null;
    sum += Math.log(a.mid / b.mid) ** 2;
  }
  return Math.sqrt(sum);
}

function priceTimeIssue(w, observed) {
  if (w.status !== "fresh") return "status_not_fresh";
  if (
    w.ageSeconds != null &&
    (!valid(w.ageSeconds) || w.ageSeconds < 0 || w.ageSeconds > 120)
  )
    return "invalid_age";
  const source = timestamp(w.at);
  if (!valid(source)) return "missing_or_invalid_time";
  if (source > observed) return "future_time";
  if (observed - source > 2 * minute) return "stale_time";
  return null;
}

export async function evaluate(cycles, bars, cfg) {
  const { agents, horizonMinutes, delaySeconds, feeBps, slippageBps } = cfg;
  const market = cfg.market === undefined ? "perpetual" : cfg.market;
  const hourly = market === "paper-hourly";
  const cohort = cfg.cohort === undefined ? "all" : cfg.cohort;
  check(cohort === "all" || cohort === "flat-start", "unknown cohort");
  check(hourly || market === "perpetual", "unknown market");
  const step = hourly ? hour : minute;
  const start = timestamp(cfg.start),
    cutoff = timestamp(cfg.end) - 7 * day;
  check(
    valid(start) &&
      valid(cutoff) &&
      start < cutoff &&
      cutoff % day === 0 &&
      cfg.mode === "tune",
    "invalid or unsealed partition",
  );
  check(
    Array.isArray(agents) &&
      agents.length === 5 &&
      new Set(agents).size === 5 &&
      agents.every((a) => Number.isSafeInteger(a) && a > 0),
    "invalid house roster",
  );
  check(
    Number.isInteger(horizonMinutes) &&
      horizonMinutes >= 1 &&
      horizonMinutes <= 2880 &&
      Number.isInteger(delaySeconds) &&
      delaySeconds >= 0 &&
      delaySeconds <= 600,
    "invalid time assumptions",
  );
  if (hourly) {
    check(
      horizonMinutes % 60 === 0 &&
        feeBps === undefined &&
        slippageBps === undefined,
      "direction only requires whole hours and no costs",
    );
  } else
    check(
      [feeBps, slippageBps].every((x) => valid(x) && x >= 0 && x <= 1000),
      "explicit per-side costs required",
    );
  const stats = {},
    openEvidence = {},
    exclusions = {},
    records = [],
    ids = new Set(),
    wanted = new Set();
  const reject = (k) => count(exclusions, k);
  for await (const r of cycles) {
    check(
      r.house === true && agents.includes(r.agent),
      "non-house or unapproved agent",
    );
    const ts = timestamp(r.ts);
    check(
      valid(ts) && ts >= start && ts < cutoff,
      "cycle outside training partition",
    );
    check(
      typeof r.cycle === "string" && /^\d+$/.test(r.cycle) && !ids.has(r.cycle),
      "duplicate or invalid cycle",
    );
    ids.add(r.cycle);
    count(stats, "cycles");
    check(
      r.version === "coinrithm.decision-input.v1" &&
        r.visibility === "private" &&
        r.completeness === "partial" &&
        Array.isArray(r.actions) &&
        Array.isArray(r.watch),
      "unexpected projection",
    );
    if (
      r.projection != null &&
      !/^coinrithm\.decision-input-projection\.v[23]$/.test(r.projection)
    )
      throw new Error("unknown projection");
    count(
      stats,
      r.projection?.endsWith("v3") ? "v3" : r.projection ? "v2" : "v1",
    );
    if (r.truncated) count(stats, "truncatedWatch");
    const observed = timestamp(r.asOf);
    if (
      r.outcome !== "returned" ||
      r.phase !== "decision_input" ||
      r.failed !== false ||
      r.called !== true
    ) {
      reject("not_model_decision");
      continue;
    }
    if (
      !/^sha256:[a-f0-9]{64}$/.test(r.config ?? "") ||
      !valid(observed) ||
      observed > ts ||
      observed < start ||
      ts - observed > 10 * minute
    ) {
      reject("invalid_context");
      continue;
    }
    if (!Number.isSafeInteger(r.route) || r.route < 1) {
      reject("unknown_model_route");
      continue;
    }
    if (cohort === "flat-start") {
      const date = r.asOf.slice(0, 10);
      if (
        r.budgetDay !== date ||
        r.ts.slice(0, 10) !== date ||
        ![r.enabled, r.cashPositive, r.flat, r.riskAvailable].every(
          (x) => typeof x === "boolean",
        )
      ) {
        reject("unverified_capacity");
        continue;
      }
      if (!r.enabled || !r.cashPositive || !r.riskAvailable || !r.flat) {
        reject(
          !r.enabled
            ? "disabled"
            : !r.cashPositive
              ? "no_cash"
              : !r.riskAvailable
                ? "daily_cap"
                : "already_in_market",
        );
        continue;
      }
      // A sequence of actions can change capacity within the cycle.
      if (r.actions.length > 1) {
        reject("multiple_actions");
        continue;
      }
      count(stats, "flatStartCycles");
    }
    const entry = (Math.floor((ts + delaySeconds * 1000) / step) + 1) * step,
      exit = entry + horizonMinutes * minute;
    if (exit >= cutoff) {
      reject("purged_boundary");
      continue;
    }
    const base = {
      agent: r.agent,
      config: r.config,
      route: r.route,
      projection: r.projection ?? "v1",
      cycle: r.cycle,
      observed,
      entry,
      exit,
    };
    const add = (w, side) => {
      if (!validCoin(w) || !positive(w.price)) {
        if (side) count(openEvidence, "invalid_asset");
        reject("invalid_asset");
        return;
      }
      const issue = priceTimeIssue(w, observed);
      if (issue) {
        if (side) count(openEvidence, issue);
        reject("unverified_price_time");
        return;
      }
      if (side) count(openEvidence, "eligible");
      records.push({ ...base, coin: coinKey(w), side });
      wanted.add(coinKey(w));
    };
    if (r.decision === "skip" && r.actions.length === 0) {
      count(stats, "modelSkips");
      for (const w of r.watch)
        if (r.watch.filter((x) => x.symbol === w.symbol).length === 1)
          add(w, 0);
    } else
      for (const a of r.actions) {
        if (a.kind !== "futures_open") continue;
        count(stats, "plannedOpens");
        if (
          r.decision !== "act" ||
          a.accepted !== true ||
          a.executed !== true ||
          a.replayed !== false
        ) {
          count(openEvidence, "not_fresh_fill");
          reject("not_fresh_fill");
          continue;
        }
        const ws = r.watch.filter((w) => w.symbol === a.symbol);
        if (ws.length !== 1 || !["long", "short"].includes(a.side)) {
          if (ws.length === 0)
            count(
              openEvidence,
              r.truncated ? "missing_watch_truncated" : "missing_watch",
            );
          else
            count(
              openEvidence,
              ws.length > 1 ? "duplicate_watch" : "invalid_side",
            );
          reject("ambiguous_or_missing_watch");
          continue;
        }
        if (typeof a.fillCoinId !== "string" || a.fillCoinId !== ws[0].coinId) {
          count(openEvidence, "unverified_fill");
          reject("unverified_fill");
          continue;
        }
        count(stats, "executedOpens");
        add(ws[0], a.side === "long" ? 1 : -1);
      }
  }
  check(ids.size > 0, "empty input or unverified roster");
  const first = (Math.floor((start + delaySeconds * 1000) / step) + 1) * step;
  for (const r of records)
    if (r.side) r.clock = clockWindow(r, first, cutoff, step);
  const tapes = new Map();
  for await (const b of bars) {
    const t = timestamp(b.t);
    const price = hourly ? b.openUsd : b.mid;
    check(
      valid(t) &&
        t % step === 0 &&
        t < cutoff &&
        validCoin(b) &&
        positive(price) &&
        b.market === market,
      "invalid bar or holdout exposure",
    );
    const k = coinKey(b);
    if (!wanted.has(k)) continue;
    check(hourly || !Object.hasOwn(b, "fundingBps"), "legacy funding input");
    if (!tapes.has(k)) tapes.set(k, new Map());
    const tape = tapes.get(k);
    check(!tape.has(t), "duplicate bar");
    tape.set(
      t,
      hourly
        ? { mid: price, volumeMissingVenues: b.volumeMissingVenues }
        : {
            mid: price,
            spreadBps: b.spreadBps,
            fundingRateBps: b.fundingRateBps,
            fundingMarkUsd: b.fundingMarkUsd,
          },
    );
  }
  const controls = new Map(),
    entries = [],
    unmatched = [],
    outcomes = [],
    pairs = [],
    used = new Set();
  records.sort(
    (a, b) =>
      a.entry - b.entry ||
      a.cycle.localeCompare(b.cycle) ||
      a.coin.localeCompare(b.coin),
  );
  for (const r of records) {
    const vol = volatility(tapes.get(r.coin), r.observed, hourly);
    if (vol === null) {
      reject(r.side ? "open_no_prior_path" : "skip_no_prior_path");
      if (r.side) unmatched.push({ r, reason: "open_no_prior_path" });
      continue;
    }
    const bucket = JSON.stringify([
      r.agent,
      r.config,
      r.route,
      r.projection,
      r.coin,
      Math.floor((r.observed % day) / (4 * 3600000)),
    ]);
    const item = { ...r, bucket, vol };
    if (r.side) entries.push(item);
    else {
      if (!controls.has(bucket)) controls.set(bucket, []);
      controls.get(bucket).push(item);
    }
  }
  const pick = random(74632);
  const measure = hourly ? directional : score;
  for (const r of entries) {
    // No look-ahead on control outcomes. Pick once, without replacement,
    // before examining either path. Never redraw a pair that lost coverage.
    const candidates = (controls.get(r.bucket) ?? []).filter(
      (x) =>
        !used.has(x.cycle) &&
        Math.abs(x.entry - r.entry) > horizonMinutes * minute &&
        Math.abs(x.vol - r.vol) <= 0.25 * r.vol,
    );
    if (!candidates.length) {
      reject("no_matched_skip");
      unmatched.push({ r, reason: "no_matched_skip" });
      continue;
    }
    const control = candidates[pick(candidates.length)];
    used.add(control.cycle);
    count(stats, "matchedBeforeCoverage");
    const tape = tapes.get(r.coin),
      a = measure(tape, r, r.side, cfg),
      b = measure(tape, control, r.side, cfg);
    outcomes.push({
      trade: r,
      t: r.entry,
      agent: r.agent,
      result: a,
      skip: typeof b === "string" ? undefined : b,
      reason: typeof b === "string" ? "control_" + b : null,
    });
    if (typeof a === "string" || typeof b === "string") {
      if (typeof a === "string") reject("entry_" + a);
      if (typeof b === "string") reject("control_" + b);
      continue;
    }
    pairs.push(pair(r, a, b, hourly));
  }
  // Measure the rest only after all seeded selections have been made.
  for (const { r, reason } of unmatched)
    outcomes.push({
      trade: r,
      t: r.entry,
      agent: r.agent,
      result: measure(tapes.get(r.coin) ?? new Map(), r, r.side, cfg),
      reason,
    });
  return {
    method: hourly ? "house-hourly-direction-v1" : "house-entry-timing-v2",
    partition: "tune",
    cutoffExclusive: new Date(cutoff).toISOString(),
    assumptions: {
      horizonMinutes,
      delaySeconds,
      market,
      cohort,
      ...(hourly
        ? { basis: "gross direction only", priorHours: 24 }
        : { feeBps, slippageBps }),
      seed: 74632,
      flatBps: 0,
    },
    stats,
    openEvidence,
    exclusions,
    ...clockComparison(outcomes, tapes, measure, cfg, hourly),
    entryCoverage: entryCoverage(outcomes, hourly),
    all: summary(pairs, hourly),
    byRosterSlot: rosterSummaries(agents, pairs, outcomes, hourly),
    long: summary(
      pairs.filter((x) => x.side === 1),
      hourly,
    ),
    short: summary(
      pairs.filter((x) => x.side === -1),
      hourly,
    ),
  };
}
// A clean EOF can follow a complete JSON row in the middle of an export.
// Validate the producer's final count and partition before releasing results.
async function* lines(path, kind, cfg, counts, digests) {
  const hash = createHash("sha256");
  const input = createReadStream(path);
  let rows = 0,
    finished = false;
  try {
    // Hash the same bytes we evaluate, including line endings and the footer.
    input.on("data", (chunk) => hash.update(chunk));
    const stream = createInterface({ input, crlfDelay: Infinity });
    for await (const line of stream) {
      if (!line.trim()) continue;
      check(!finished, "rows after export footer");
      const row = JSON.parse(line);
      if (Object.hasOwn(row, "entryExport")) {
        check(
          row.entryExport === kind &&
            (kind !== "cycles" || row.fillEvidence === "position-v1") &&
            rows > 0 &&
            row.rows === rows &&
            timestamp(row.start) === timestamp(cfg.start) &&
            timestamp(row.end) === timestamp(cfg.end),
          "incomplete or mismatched export",
        );
        finished = true;
      } else {
        rows++;
        yield row;
      }
    }
    check(finished, "missing export footer");
    counts[kind] = rows;
    digests[kind] = hash.digest("hex");
    if (cfg.expectedExportSha256 !== undefined)
      check(cfg.expectedExportSha256[kind] === digests[kind], "export changed");
  } finally {
    input.destroy();
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const [options, cycles, prices] = process.argv.slice(2);
    const cfg = JSON.parse(options);
    const exportRows = {};
    const exportSha256 = {};
    const expected = cfg.expectedExportSha256;
    const market = cfg.market ?? "perpetual";
    if (expected !== undefined)
      check(
        expected !== null &&
          typeof expected === "object" &&
          Object.keys(expected).length === 2 &&
          [market, "cycles"].every((key) => Object.hasOwn(expected, key)),
        "invalid export pins",
      );
    const report = await evaluate(
      lines(cycles, "cycles", cfg, exportRows, exportSha256),
      lines(prices, market, cfg, exportRows, exportSha256),
      cfg,
    );
    process.stdout.write(
      JSON.stringify({ ...report, exportRows, exportSha256 }, null, 2) + "\n",
    );
  } catch {
    process.stderr.write(
      "Invalid or out-of-scope input. Check export footers, hashes, house roster, projection, partition and price data.\n",
    );
    process.exitCode = 1;
  }
}
