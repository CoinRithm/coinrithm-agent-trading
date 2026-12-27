// Deterministic setup scan — the first slice of the preflight gate.
//
// The problem it solves: cautious free-tier brains were skipping 100% of cycles
// with "no clear setup" even while the tape moved 3-4%. The fix (drawn straight
// from content-engine's gate design): do NOT make the model decide whether a setup
// exists. Compute it deterministically from the indicators we already have, then
// hand the flagged setups to the model so it decides HOW to act, not WHETHER
// anything is happening. This flips the default from "no setup -> skip" to "here
// is the structure -> trade it (in your style) or give a real reason not to".
//
// Pure + stateless: no I/O, no model. Strategy-neutral — it reports the structure
// and the trend-following bias; a contrarian agent fades the same facts.

import { DEFAULT_SIGNAL_THRESHOLDS, type SignalThresholds } from "./signals.js";
import { OpenPosition, SetupSignal, WatchEntry } from "./types.js";

// Thresholds tuned to FIRE readily on a normal moving market (the failure mode we
// are fixing is under-firing). A genuinely flat tape still yields an empty list,
// which is the correct "nothing to do" signal.
// Defaults live in signals.ts (DEFAULT_SIGNAL_THRESHOLDS): |24h %| 2.0 for a
// strong push, 0.8 for a move that still confirms an EMA-stack trend, RSI 35 /
// 68, and 0.5 as the strength under which nothing is flagged. An agent may
// declare its own (spec.signals), which changes both this shortlist and the
// gate that decides whether the model is called.

function pct(n: number): string {
  return `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`;
}

// Normalize a symbol to its base asset so a watch "BTC" matches an open position
// "BTC-PERP" / "BTCUSDT" when checking whether we already hold it.
export function baseSymbol(s: string | undefined): string {
  return (s ?? "")
    .toUpperCase()
    .replace(/[-/]?(PERP|USDT|USDC|USD)$/i, "")
    .replace(/[^A-Z0-9]/g, "");
}

export interface SetupNoteOptions {
  /** Write the notes of runner versions up to 0.7.21 (RunnerDeps.promptV1). */
  promptV1?: boolean;
  /** The agent's rules let it add to a held position (canAddToFutures). */
  canAdd?: boolean;
}

// Classify ONE coin into its setups. Usually one (the trend/breakout read), but a
// TRENDING coin that is also RSI-extreme emits a SECOND, counter-trend "fade"
// signal — the same structure is a momentum trade to a trend-follower and a
// mean-reversion trade to a contrarian, so we surface both and let each agent pick
// the one matching its style (fixes contrarians skipping "no setup fits me").
function classify(
  w: WatchEntry,
  openPositions: OpenPosition[],
  t: SignalThresholds,
  opts: SetupNoteOptions,
): SetupSignal[] {
  const ind = w.indicators;
  if (!ind) return [];
  const ch = w.change24h ?? 0;
  const rsi = ind.rsi14;
  const up = ind.ema20AboveEma50 === true && ind.aboveEma20 === true;
  const down = ind.ema20AboveEma50 === false && ind.aboveEma20 === false;
  const oversold = rsi != null && rsi <= t.rsiOversold;
  const overbought = rsi != null && rsi >= t.rsiOverbought;

  // Compact, factual note the model reads (no interpretation — just the structure).
  const facts: string[] = [`${pct(ch)} 24h`];
  if (up) facts.push("price>EMA20>EMA50 (uptrend)");
  else if (down) facts.push("price<EMA20<EMA50 (downtrend)");
  if (rsi != null)
    facts.push(
      `RSI ${Math.round(rsi)}${oversold ? " oversold" : overbought ? " overbought" : ""}`,
    );
  if (ind.brokeRecentHigh === true) facts.push("broke 20-bar high");
  if (ind.brokeRecentLow === true) facts.push("broke 20-bar low");
  // Volatility only. How far a stop sits from it is the strategy's own rule;
  // the first notes suggested one several times tighter than those rules.
  if (ind.atr14 != null && ind.asOfClose)
    facts.push(
      `ATR ${((100 * ind.atr14) / ind.asOfClose).toFixed(1)}%${opts.promptV1 ? " (stop ~1.5xATR)" : ""}`,
    );
  const note = facts.join(" · ");

  const out: SetupSignal[] = [];

  // Primary trend-following / breakout read.
  if (ind.brokeRecentHigh === true) {
    out.push({
      symbol: w.symbol,
      kind: "breakout",
      bias: "long",
      strength: 0.8,
      note,
    });
  } else if (ind.brokeRecentLow === true) {
    out.push({
      symbol: w.symbol,
      kind: "breakdown",
      bias: "short",
      strength: 0.8,
      note,
    });
  } else if (up && ch >= t.leanMovePct) {
    out.push({
      symbol: w.symbol,
      kind: "uptrend",
      bias: "long",
      strength: ch >= t.strongMovePct ? 0.75 : 0.6,
      note,
    });
  } else if (down && ch <= -t.leanMovePct) {
    out.push({
      symbol: w.symbol,
      kind: "downtrend",
      bias: "short",
      strength: ch <= -t.strongMovePct ? 0.75 : 0.6,
      note,
    });
  } else if (overbought) {
    out.push({
      symbol: w.symbol,
      kind: "stretched",
      bias: "fade-short",
      strength: 0.55,
      note,
    });
  } else if (oversold) {
    out.push({
      symbol: w.symbol,
      kind: "stretched",
      bias: "fade-long",
      strength: 0.55,
      note,
    });
  } else if (Math.abs(ch) >= t.strongMovePct) {
    // A strong move with no clean EMA stack — still tradeable momentum.
    out.push({
      symbol: w.symbol,
      kind: ch > 0 ? "uptrend" : "downtrend",
      bias: ch > 0 ? "long" : "short",
      strength: 0.55,
      note,
    });
  }

  // Secondary COUNTER-TREND fade: a standing trend that is ALSO RSI-extreme is a
  // mean-reversion candidate. Only add it when the primary was the trend itself
  // (so we don't double-list a pure stretched read).
  const primaryIsTrend =
    out[0] &&
    (out[0].kind === "uptrend" ||
      out[0].kind === "downtrend" ||
      out[0].kind === "breakout" ||
      out[0].kind === "breakdown");
  if (primaryIsTrend && (oversold || overbought)) {
    out.push({
      symbol: w.symbol,
      kind: "stretched",
      bias: oversold ? "fade-long" : "fade-short",
      strength: 0.6,
      note: `${note} — counter-trend fade (mean-reversion: ${oversold ? "oversold within downtrend" : "overbought within uptrend"})`,
    });
  }

  // Opt-in (signals.pullbackAtr): a standing trend that came back to its slow
  // average. The price then sits under EMA20, so the trend read above stays
  // silent and a strategy that enters on pullbacks would never be asked.
  if (
    t.pullbackAtr !== undefined &&
    ind.ema20AboveEma50 != null &&
    ind.ema50 != null &&
    ind.asOfClose != null &&
    ind.atr14 != null &&
    ind.atr14 > 0 &&
    Math.abs(ind.asOfClose - ind.ema50) <= t.pullbackAtr * ind.atr14
  ) {
    const kind = ind.ema20AboveEma50 ? "uptrend" : "downtrend";
    if (!out.some((s) => s.kind === kind))
      out.push({
        symbol: w.symbol,
        kind,
        bias: ind.ema20AboveEma50 ? "long" : "short",
        strength: 0.6,
        note: `${note} · EMA20 ${ind.ema20AboveEma50 ? "above" : "below"} EMA50, price back within ${t.pullbackAtr} x ATR of EMA50 (pullback)`,
      });
  }

  // Position awareness: if we already hold this symbol, tag every signal with the
  // side held AND the position's win/loss state right in the note — so the model
  // ADDS to a winner (only with free margin), trails, or cuts a loser, instead of
  // pointlessly re-opening the same size into the margin cap (the open_margin_
  // exceeds_cap churn). A winner with room is the one case a same-side "open" is OK
  // (scaling in), if the agent's rules allow an add at all; otherwise it's
  // manage-only.
  const wb = baseSymbol(w.symbol);
  const pos = wb
    ? openPositions.find((p) => baseSymbol(p.symbol) === wb)
    : undefined;
  const held =
    pos && (pos.side === "long" || pos.side === "short") ? pos.side : undefined;
  if (held) {
    const u = pos?.unrealizedPnlMusd;
    const tag =
      u == null
        ? ` [HELD ${held} — manage, do NOT re-open]`
        : u >= 0
          ? ` [HELD ${held}, +${Math.round(u)}mUSD WINNER${
              opts.promptV1
                ? " — ADD only if you have free margin (scale into strength), else trail the stop; never re-open the same size]"
                : opts.canAdd
                  ? " — ADD only if you have free margin (scale into strength), else apply your exit rules; never re-open the same size]"
                  : ": apply your exit rules; you cannot add to it, do NOT re-open]"
            }`
          : ` [HELD ${held}, ${Math.round(u)}mUSD loser${opts.promptV1 ? " — trail or cut" : ": apply your exit rules"}; do NOT average down or re-open]`;
    for (const s of out) {
      s.held = held;
      s.note = s.note + tag;
    }
  }

  return out;
}

// Scan the whole watchlist, return the flagged setups strongest-first. An empty
// list = a flat tape = a legitimate reason to skip new entries this cycle. Setups
// on a symbol we already hold are tagged `held` (manage, don't re-open).
export function scanSetups(
  watch: WatchEntry[],
  openPositions: OpenPosition[] = [],
  thresholds: SignalThresholds = DEFAULT_SIGNAL_THRESHOLDS,
  opts: SetupNoteOptions = {},
): SetupSignal[] {
  const out: SetupSignal[] = [];
  for (const w of watch) {
    for (const s of classify(w, openPositions, thresholds, opts))
      if (s.strength >= thresholds.minStrength) out.push(s);
  }
  return out.sort((a, b) => b.strength - a.strength);
}
