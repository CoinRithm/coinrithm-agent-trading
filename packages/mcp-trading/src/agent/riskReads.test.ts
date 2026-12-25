import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoinRithmClient } from "./client.js";
import { newState, rollDay } from "./state.js";
import { completeBook, pollTrades } from "./riskReads.js";

const asOf = "2026-12-25T00:01:00.000Z";
const yesterday = "2026-12-24T23:59:50.000Z";
const today = "2026-12-25T00:00:00.000Z";
const row = (
  id = 1,
  realizedPnlMusd: number | null = -600,
  venue = "futures",
  closedAt = asOf,
) => ({ id, venue, closedAt, realizedPnlMusd });
const ok = (trades: unknown[], extra = {}) => ({
  ok: true,
  status: 200,
  data: { asOf, walletId: 7, trades, ...extra },
});
const client = (trades: unknown) => ({ trades }) as CoinRithmClient;
const page = (rows: unknown[], extra = {}) =>
  client(async () => ok(rows, extra));

describe("realized trade sync", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(asOf));
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  it("counts the omitted 51st loss, even with tied timestamps", async () => {
    const rows = [
      ...Array.from({ length: 50 }, (_, i) => row(i + 1, 0)),
      row(51),
    ];
    const read = vi.fn(async ({ limit }) => ok(rows.slice(0, limit)));
    const s = newState("test");
    s.cursor = yesterday;
    const r = await pollTrades(client(read), s);
    expect(read).toHaveBeenCalledWith(
      { venue: "all", updatedSince: yesterday, limit: 100 },
      undefined,
    );
    expect(r.next?.realizedPnlTodayMusd).toBe(-600);
    expect(r.newClosedTrades).toHaveLength(51);
    expect(s.seen).toEqual([]);
  });
  it("re-reads a saturated mixed book with three bounded calls using the first watermark", async () => {
    const rows = Array.from({ length: 51 }, (_, i) => row(i + 1, -1));
    const pm = rows.map((r) => ({ ...r, venue: "pm" }));
    const read = vi.fn(async ({ venue }) =>
      venue === "all"
        ? ok([...rows, ...pm].slice(0, 100))
        : ok(
            venue === "pm" ? pm : venue === "spot" ? [row(1, 2, "spot")] : rows,
            { asOf: "2026-12-25T00:01:02.000Z" },
          ),
    );
    const r = await pollTrades(client(read), newState("test"));
    expect(read).toHaveBeenCalledTimes(4);
    for (const [query] of read.mock.calls)
      expect(query).toMatchObject({ updatedSince: today, limit: 100 });
    expect(r.syncCursor).toBe(asOf);
    expect(r.next?.realizedPnlTodayMusd).toBe(-100);
    expect(r.next?.seen).toHaveLength(103);
  });
  it.each(["full", "failure", "wrongVenue", "wrongWallet", "partial"])(
    "never commits a partial split poll (%s)",
    async (mode) => {
      const rows = Array.from({ length: 100 }, (_, i) => row(i + 1));
      const read = async ({ venue }: { venue: string }) => {
        if (venue === "all" || mode === "full") return ok(rows);
        if (venue === "futures") return ok([row()]);
        if (mode === "failure") return { ok: false, status: 503 };
        if (mode === "wrongVenue") return ok([row()]);
        if (mode === "wrongWallet") return ok([], { walletId: 8 });
        return ok([], { count: 1 });
      };
      const s = newState("test");
      s.cursor = yesterday;
      const r = await pollTrades(client(read), s);
      expect(r.issue).toBeTruthy();
      expect(r.syncCursor).toBe(yesterday);
      expect(r.next).toBeUndefined();
      expect(r.newClosedTrades).toEqual([]);
    },
  );
  it("reopens an agent that was away while more than one page closed", async () => {
    const before = "2026-12-23T10:00:00.000Z";
    const pm = [
      row(1, -40, "pm", today),
      ...Array.from({ length: 99 }, (_, i) => row(i + 2, -1, "pm", before)),
    ];
    const read = async ({ venue }: { venue: string }) =>
      ok(venue === "all" || venue === "pm" ? pm : []);
    const s = newState("test");
    s.cursor = "2026-12-20T00:00:00.000Z";
    const r = await pollTrades(client(read), s);
    expect(r.issue).toBeUndefined();
    expect(r.olderUnread).toEqual(["pm"]);
    expect(r.syncCursor).toBe(asOf);
    expect(r.next?.realizedPnlTodayMusd).toBe(-40);
    expect(r.next?.realizedPnlMusd).toBe(-139);
    expect(r.next?.sessionGap).toEqual({ venues: ["pm"], peakMusd: 0 });
  });
  it("remembers results it never read until the owner sets the peak back", async () => {
    const before = "2026-12-23T10:00:00.000Z";
    const full = Array.from({ length: 100 }, (_, i) =>
      row(i + 1, -1, "pm", before),
    );
    const read = async ({ venue }: { venue: string }) =>
      ok(venue === "all" || venue === "pm" ? full : []);
    const s = newState("test");
    s.cursor = "2026-12-20T00:00:00.000Z";
    s.realizedPnlMusd = 30;
    s.peakRealizedMusd = 50;
    const first = await pollTrades(client(read), s);
    // The next poll is clean and even earns a new peak. The gap stays, also
    // after the state went through its file.
    const saved = JSON.parse(
      JSON.stringify({ ...s, ...first.next, cursor: first.syncCursor }),
    );
    const second = await pollTrades(page([row(101, 200)]), saved);
    expect(second.olderUnread).toBeUndefined();
    expect(second.next?.sessionGap).toEqual({ venues: ["pm"], peakMusd: 130 });
    const restarted = { ...saved, ...second.next };
    const held = await pollTrades(page([]), restarted);
    expect(held.next?.sessionGap).toBeDefined();
    const after = await pollTrades(page([]), {
      ...restarted,
      peakRealizedMusd: 90,
    });
    expect(after.next?.sessionGap).toBeUndefined();
  });
  it("does not trust a full page that is out of order", async () => {
    const before = "2026-12-23T10:00:00.000Z";
    const pm = [
      ...Array.from({ length: 98 }, (_, i) => row(i + 1, -1, "pm", before)),
      row(99, -40, "pm", today),
      row(100, -1, "pm", before),
    ];
    const read = async ({ venue }: { venue: string }) =>
      ok(venue === "all" || venue === "pm" ? pm : []);
    const r = await pollTrades(client(read), newState("test"));
    expect(r.issue).toBe("incomplete pm trade page");
    expect(r.next).toBeUndefined();
  });
  it("keeps a pending close retryable, then applies finalization and corrections once across restarts", async () => {
    const s = newState("test");
    const pending = await pollTrades(page([row(1, null), row(2, 7, "pm")]), s);
    expect(pending.issue).toBe("trade accounting pending");
    expect(pending.next).toBeUndefined();
    expect(pending.syncCursor).toBeNull();
    const final = await pollTrades(page([row(), row(), row(2, 7, "pm")]), s);
    expect(final.next?.realizedPnlTodayMusd).toBe(-593);
    const saved = JSON.parse(
      JSON.stringify({ ...s, ...final.next, cursor: asOf }),
    );
    const changed = await pollTrades(page([row(1, -500)]), saved);
    expect(changed.next?.realizedPnlMusd).toBe(-493);
    const again = await pollTrades(page([row(1, -500)]), {
      ...saved,
      ...changed.next,
    });
    expect(again.newClosedTrades).toEqual([]);
    expect(again.next?.realizedPnlTodayMusd).toBe(-493);
  });
  it("migrates the old cursor by replaying the day without charging seen futures twice", async () => {
    const s = {
      ...newState("test"),
      cursor: asOf,
      seen: ["futures:1"],
      realizedPnlMusd: -650,
      realizedPnlTodayMusd: -650,
    };
    const read = vi.fn(async () =>
      ok([row(), row(1, -5, "pm"), row(1, -8, "spot")]),
    );
    const r = await pollTrades(client(read), s);
    expect(read).toHaveBeenCalledWith(
      expect.objectContaining({ updatedSince: today }),
      undefined,
    );
    expect(r.next?.realizedPnlMusd).toBe(-663);
    expect(r.next?.realizedPnlTodayMusd).toBe(-613);
  });
  it("dates a late prior-day loss by closure and keeps voids and spot buys neutral", async () => {
    const s = newState("test");
    s.cursor = yesterday;
    const r = await pollTrades(
      page([
        row(1, -600, "futures", yesterday),
        row(2, -3, "pm", today),
        { ...row(3, null, "pm"), detail: { status: "void_refunded" } },
        { ...row(4, null, "spot"), side: "BUY" },
      ]),
      s,
    );
    expect(r.next?.realizedPnlMusd).toBe(-603);
    expect(r.next?.realizedPnlTodayMusd).toBe(-3);
    expect(r.newClosedTrades.map((t) => t.realizedPnlMusd)).toEqual([
      -600, -3, 0, 0,
    ]);
  });
  it("retries a poll spanning UTC midnight from the old cursor", async () => {
    vi.setSystemTime(new Date(yesterday));
    const s = newState("test");
    s.cursor = yesterday;
    const r = await pollTrades(
      client(async () => {
        vi.setSystemTime(new Date(asOf));
        return ok([row(1, -600, "pm", yesterday)]);
      }),
      s,
    );
    expect(r.issue).toMatch(/rollover/);
    expect(r.syncCursor).toBe(yesterday);
    const next = await pollTrades(
      page([row(1, -600, "pm", yesterday), row(2, -3)]),
      rollDay(s),
    );
    expect(next.next?.realizedPnlTodayMusd).toBe(-3);
  });
  it.each([
    [{ ...row(), closedAt: null }],
    [row(1, 5, "other")],
    [row(), row(1, -2)],
    [row(0)],
    [row(1, 0, "pm", "2026-12-26T00:00:00Z")],
  ])(
    "holds the cursor on invalid or inconsistent input %j",
    async (...rows) => {
      expect(
        (await pollTrades(page(rows), newState("test"))).next,
      ).toBeUndefined();
    },
  );
  it("keeps overlapping ids in bounded memory", async () => {
    const seen = Array.from({ length: 500 }, (_, i) => "futures:" + (i + 1));
    const r = await pollTrades(page([row(), row(501)]), {
      ...newState("test"),
      seen,
    });
    expect(r.next?.seen).toHaveLength(500);
    expect(r.next?.seen).toContain("futures:1");
    expect(r.next?.seen).not.toContain("futures:2");
  });
});

describe("open book completeness", () => {
  it.each([
    ["pm", 200],
    ["futures", 1000],
  ] as const)(
    "checks the %s open cap separately from historical rows",
    (venue, limit) => {
      const positions = Array.from({ length: limit }, (_, i) => ({
        id: i + 1,
        status: "open",
      }));
      expect(completeBook({ positions }, venue)).toBe(false);
      positions[0].status = "closed";
      expect(completeBook({ positions }, venue)).toBe(true);
      expect(completeBook({ positions: [] }, venue)).toBe(true);
    },
  );
  it.each([
    {},
    { positions: [null] },
    { positions: [{ id: 1 }, { id: 1 }] },
    { positions: [{ id: 1, status: "unknown" }] },
    { positions: [], total: 1 },
    { positions: [], updatedSince: asOf },
  ])("rejects malformed or partial snapshots %j", (data) => {
    expect(completeBook(data, "pm")).toBe(false);
  });
});
