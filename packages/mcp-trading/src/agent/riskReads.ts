import type { CoinRithmClient } from "./client.js";
import type { AgentTrace, RunState } from "./types.js";
import { asNum, asObj, asStr } from "./extract.js";
import { dayKey } from "./util.js";
import { accrueRealized } from "./state.js";

type Venue = "spot" | "futures" | "pm";
const venues: Venue[] = ["futures", "spot", "pm"];
const limit = 100;
type Row = Record<string, unknown>;

// The API includes historical rows as backfill. Only OPEN rows consume
// the independent open-position limits in the two controllers.
export function completeBook(data: unknown, venue: "futures" | "pm"): boolean {
  const page = asObj(data);
  const rows = page.positions;
  if (
    !Array.isArray(rows) ||
    page.hasMore ||
    page.truncated ||
    page.updatedSince ||
    (asNum(page.total) ?? 0) > rows.length ||
    (asNum(page.count) ?? 0) > rows.length
  )
    return false;
  const ids = new Set<number>();
  let open = 0;
  for (const raw of rows) {
    const { id, status } = asObj(raw);
    const n = Number(asNum(id) ?? asStr(id));
    if (!Number.isSafeInteger(n) || n <= 0 || ids.has(n)) return false;
    ids.add(n);
    if (status === "open" || status === undefined) open++;
    else if (
      !(
        venue === "pm"
          ? ["settled_win", "settled_loss", "void_refunded", "closed"]
          : ["closed", "liquidated"]
      ).includes(String(status))
    )
      return false;
  }
  return open < (venue === "pm" ? 200 : 1000);
}

export interface TradeSync {
  polledBeforeWrite: boolean;
  syncCursor: string | null;
  newClosedTrades: Row[];
  issue?: string;
  walletChanged?: boolean;
  walletId?: number;
  // Venues whose results from before today did not all fit into one read.
  olderUnread?: string[];
  // Internal reconciliation data never enters the model prompt.
  next?: Pick<
    RunState,
    | "seen"
    | "bookings"
    | "realizedPnlTodayMusd"
    | "realizedPnlMusd"
    | "peakRealizedMusd"
    | "sessionGap"
  >;
}

function utc(value: unknown): string | undefined {
  const s = asStr(value);
  if (
    !s ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(s) ||
    !Number.isFinite(Date.parse(s))
  )
    return;
  const iso = new Date(s).toISOString();
  return iso.slice(0, 19) === s.slice(0, 19) ? iso : undefined;
}

function result(row: Row): number | undefined {
  if (row.venue === "pm" && asObj(row.detail).status === "void_refunded")
    return 0;
  if (
    row.venue === "spot" &&
    asStr(row.side)?.toLowerCase() === "buy" &&
    row.realizedPnlMusd === null
  )
    return 0;
  return asNum(row.realizedPnlMusd);
}

// Rows arrive newest first. A full page that reaches back before today still
// holds every result of today, so the daily loss is exact. Without this an
// agent that was away while 100 trades closed in one venue could never open
// again: its cursor would stay put while the window only grows.
function coversToday(rows: Row[], midnight: string): boolean {
  const times = rows.map((row) => utc(row.closedAt) ?? "");
  const oldest = times.at(-1);
  return (
    !!oldest &&
    oldest < midnight &&
    times.every((time, i) => i === 0 || time <= times[i - 1]!)
  );
}

// Results that fell off a full page never reach the session total, because the
// endpoint cannot be asked for older rows. The drawdown limit compares that
// total with its peak, so the gap outlives the poll that found it. Only a
// restart by the owner closes it: that alone sets the peak back.
function openGap(
  state: RunState,
  olderUnread: string[],
  peakMusd: number,
): RunState["sessionGap"] {
  const gap = state.sessionGap;
  const known = gap && state.peakRealizedMusd >= gap.peakMusd ? gap.venues : [];
  const venues = [...new Set([...known, ...olderUnread])];
  return venues.length > 0 ? { venues, peakMusd } : undefined;
}

// One bounded read normally. The endpoint has no page token. At saturation
// restart each venue at the SAME lower bound and retain the FIRST watermark.
export async function pollTrades(
  client: CoinRithmClient,
  state: RunState,
  trace?: AgentTrace,
): Promise<TradeSync> {
  const midnight = state.dayKey + "T00:00:00.000Z";
  const updatedSince =
    state.cursor && (state.bookings || state.cursor < midnight)
      ? state.cursor
      : midnight;
  const read = (venue: string) =>
    client.trades({ venue, updatedSince, limit }, trace);
  const failed = (issue: string, polledBeforeWrite = true): TradeSync => ({
    issue,
    polledBeforeWrite,
    syncCursor: state.cursor,
    newClosedTrades: [],
  });
  const first = await read("all");
  if (!first.ok) return failed("trade poll failed", false);
  const page = asObj(first.data);
  const cursor = utc(page.asOf);
  const walletId = asNum(page.walletId);
  if (state.syncWalletId !== undefined && walletId !== state.syncWalletId)
    return { ...failed("paper wallet changed", false), walletChanged: true };
  if (
    !cursor ||
    (state.cursor && cursor < state.cursor) ||
    !Array.isArray(page.trades)
  )
    return failed("invalid trade page");
  let rows = page.trades.map(asObj);
  const olderUnread: string[] = [];
  if (
    rows.length >= limit ||
    page.hasMore ||
    page.truncated ||
    (asNum(page.count) ?? 0) > rows.length
  ) {
    rows = [];
    for (const venue of venues) {
      const response = await read(venue);
      if (!response.ok) return failed("venue poll failed", false);
      const part = asObj(response.data);
      if (!Array.isArray(part.trades))
        return failed("incomplete " + venue + " trade page");
      const items = part.trades.map(asObj);
      const full =
        items.length >= limit ||
        !!part.hasMore ||
        !!part.truncated ||
        (asNum(part.count) ?? 0) > items.length;
      if (
        !utc(part.asOf) ||
        part.walletId !== page.walletId ||
        items.some((row) => row.venue !== venue) ||
        (full && !coversToday(items, midnight))
      )
        return failed("incomplete " + venue + " trade page");
      if (full) olderUnread.push(venue);
      rows.push(...items);
    }
    rows.sort((a, b) => String(b.closedAt).localeCompare(String(a.closedAt)));
  }

  // Upgrade a futures-only cursor by rebuilding the UTC day once. Previously
  // seen ids already contributed to the session total, never add them twice.
  const seen = new Set(state.seen);
  const bookings = { ...state.bookings };
  const replay = !state.bookings && !!state.cursor;
  const totals = { ...state };
  if (replay) totals.realizedPnlTodayMusd = 0;
  const adjustments: { closedAt: string; realizedPnlMusd: number }[] = [];
  const changes: Row[] = [];
  const batch = new Set<string>();
  for (const row of rows) {
    const id = asNum(row.id);
    const closed = utc(row.closedAt);
    const pnl = result(row);
    if (
      id === undefined ||
      !Number.isSafeInteger(id) ||
      id <= 0 ||
      !venues.includes(row.venue as Venue) ||
      !closed
    )
      return failed("invalid closed trade");
    if (pnl === undefined) return failed("trade accounting pending");
    const day = closed.slice(0, 10);
    if (day > state.dayKey) return failed("trade day ahead of runner");
    const key = row.venue + ":" + id;
    const prev = bookings[key];
    if (batch.has(key)) {
      if (prev.pnl !== pnl || prev.day !== day)
        return failed("conflicting trade results");
      continue;
    }
    batch.add(key);
    const known = seen.delete(key);
    seen.add(key);
    if (prev && prev.pnl === pnl && prev.day === day) continue;
    if (prev)
      adjustments.push({ closedAt: prev.day, realizedPnlMusd: -prev.pnl });
    if (!known || prev)
      adjustments.push({ closedAt: closed, realizedPnlMusd: pnl });
    else if (replay && day === state.dayKey) totals.realizedPnlTodayMusd += pnl;
    if (!known || prev) changes.push({ ...row, realizedPnlMusd: pnl });
    bookings[key] = { day, pnl };
  }
  if (dayKey() !== state.dayKey) return failed("UTC rollover during poll");
  // Refresh overlapping ids before eviction. A complete split poll has at
  // most 300 ids, so every member of this window survives a restart.
  const keys = [...seen];
  for (const key of keys.slice(0, -500)) delete bookings[key];
  accrueRealized(totals, adjustments);
  return {
    polledBeforeWrite: true,
    syncCursor: cursor,
    newClosedTrades: changes,
    walletId,
    ...(olderUnread.length > 0 ? { olderUnread } : {}),
    next: {
      seen: keys.slice(-500),
      bookings,
      realizedPnlTodayMusd: totals.realizedPnlTodayMusd,
      realizedPnlMusd: totals.realizedPnlMusd,
      peakRealizedMusd: totals.peakRealizedMusd,
      sessionGap: openGap(state, olderUnread, totals.peakRealizedMusd),
    },
  };
}
