import { pmPaperAgentOpenSchema, pmPaperCloseSchema } from "./pmPaperV2.js";
// Registers the CoinRithm trading tools on an MCP server instance.
//
// Every tool wraps exactly one /api/agent/* call. Tool results return the raw
// JSON body as text so the model sees the real server response (incl. error
// shapes like { error, blockReasons }). HTTP-level failures are surfaced as
// isError results rather than thrown so the model can react.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import type {
  ServerNotification,
  ServerRequest,
  ToolAnnotations,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  ARENA_WINDOWS,
  CoinRithmClient,
  bearerFromHeader,
  type ApiResult,
} from "./client.js";
import { PAPER_EXECUTION_VERSION } from "./executionPolicy.js";

// Served once in the MCP server instructions (instructions.ts). Names the
// versioned execution policy and never claims costless execution
// (drift-tested in executionPolicy.test.ts).
export const PAPER_NOTE =
  "Paper trading only — virtual funds (50,000 mUSD). Not financial advice. " +
  `Paper fills run under the versioned ${PAPER_EXECUTION_VERSION} policy and ` +
  "apply a disclosed execution cost folded into realized PnL: " +
  "spot/futures pay a taker fee (spot market orders also pay half-spread + " +
  "slippage); PM fills at the ask with size-based slippage and a Polymarket-" +
  "shaped taker fee, with entryProbability kept at the mid for calibration. " +
  "See the executionModel in quote/trade results — a rehearsal cost, not an " +
  "exchange fill guarantee.";

// Per-tool form of PAPER_NOTE. The full note is sent once in the server
// instructions (instructions.ts); every tool still names the versioned
// execution policy and its disclosed cost (drift-tested with PAPER_NOTE).
export const PAPER_NOTE_SHORT =
  `Paper trading only (virtual mUSD). Fills follow ${PAPER_EXECUTION_VERSION} ` +
  "with a disclosed execution cost; see executionModel in quote/trade results.";

// The same result envelope on every tool: { httpStatus, ok, ledgerEventId,
// ledgerStatus, body }. It is sent 40 times in tools/list, so its field
// descriptions live in the server instructions' wording, not here: httpStatus
// is CoinRithm's HTTP status (0 = network error), ok is a 2xx, the ledger
// fields come from /api/agent/* writes, and body is the parsed response.
// zod 4 publishes the safe-integer range as minimum/maximum on every unbounded
// integer: 56 bytes on each of the 49 result envelopes. An undefined key is
// dropped when the list is serialized, so this stays {"type":"integer"}.
const NO_SAFE_INTEGER_RANGE = { minimum: undefined, maximum: undefined };
const API_RESULT_OUTPUT_SCHEMA = {
  httpStatus: z.number().int().meta(NO_SAFE_INTEGER_RANGE),
  ok: z.boolean(),
  ledgerEventId: z.string().nullable().optional(),
  ledgerStatus: z.string().nullable().optional(),
  // Explicitly optional: zod 4 no longer treats an unknown key as optional,
  // and a required body would fail clients that validate structured output.
  body: z.unknown().optional(),
};

// zod 4's JSON Schema converter leaves `additionalProperties` out of a plain
// input object. Parsing still strips unknown keys, as before; this keeps the
// published schema saying that no other arguments exist, as it did on zod 3.
const CLOSED = { additionalProperties: false } as const;

const AGENT_TRACE_SCHEMA = z
  .object({
    runId: z.string().min(1).optional().describe("Agent run id for grouping."),
    decisionId: z
      .string()
      .min(1)
      .optional()
      .describe("Agent decision id for quote/write attribution."),
    strategyLabel: z
      .string()
      .min(1)
      .max(120)
      .optional()
      .describe("Short strategy label, self-reported by the caller."),
    confidence: z
      .number()
      .min(0)
      .max(1)
      .optional()
      .describe("Optional confidence score from 0 to 1."),
    rationaleSummary: z
      .string()
      .min(1)
      .max(1200)
      .optional()
      .describe(
        "Optional concise rationale summary. Do not include chain-of-thought, secrets, or account identity.",
      ),
  })
  .meta(CLOSED)
  .optional()
  .describe("Optional private trace metadata stored in the caller's ledger.");

// Optional SELF-REPORTED provenance a caller attaches to a PM open/opportunity so the
// durable artifact records WHAT RAN. Every field carries NO trust: the server always
// stamps the execution/evaluation policy versions AND providerVerified itself
// (providerVerified can NEVER be raised by a caller), validates/caps each value, and
// hex-checks the hashes. Sending ANY block (even {}) makes the artifact schemaVersion 2.
const PROVENANCE_REPORT_SCHEMA = z
  .object({
    runtimeKind: z
      .enum(["hosted_scheduler", "self_host_runner", "byo_api", "mcp_tool"])
      .optional()
      .describe("The runtime surface you ran on (self-reported; no trust)."),
    packageVersion: z.string().max(40).optional(),
    bundleId: z.string().max(120).optional(),
    bundleVersion: z.string().max(40).optional(),
    skillVersions: z
      .record(z.string(), z.string())
      .optional()
      .describe("{skillId: version}. Capped: 50 keys, key<=120 / value<=40."),
    promptHash: z
      .string()
      .regex(/^[0-9a-fA-F]{64}$/)
      .optional()
      .describe(
        "sha256 hex of your exact prompt strings. HASH ONLY — never raw text.",
      ),
    configHash: z
      .string()
      .regex(/^[0-9a-fA-F]{64}$/)
      .optional()
      .describe(
        "sha256 hex of your resolved config/spec. HASH ONLY — never raw text.",
      ),
    modelProvider: z.string().max(80).optional(),
    modelName: z.string().max(80).optional(),
    evidenceRef: z
      .object({
        snapshotIds: z
          .array(z.string().max(200))
          .optional()
          .describe("Opaque snapshot ids (capped at 100)."),
        sourceCapturedAt: z
          .string()
          .optional()
          .describe("Source capture time (ISO 8601)."),
      })
      .meta(CLOSED)
      .optional()
      .describe(
        "Pointers to the observation evidence (never the evidence itself).",
      ),
  })
  .meta(CLOSED)
  .optional()
  .describe(
    "Optional self-reported provenance (WHAT RAN). No trust: the server stamps " +
      "policy versions + providerVerified itself. Any block (even {}) makes the " +
      "artifact schemaVersion 2.",
  );

function readOnlyAnnotations(title: string): ToolAnnotations {
  return {
    title,
    readOnlyHint: true,
    destructiveHint: false,
    openWorldHint: true,
  };
}

function mutatingAnnotations(
  title: string,
  opts: { destructive?: boolean; idempotent?: boolean } = {},
): ToolAnnotations {
  return {
    title,
    readOnlyHint: false,
    destructiveHint: opts.destructive ?? false,
    idempotentHint: opts.idempotent ?? false,
    openWorldHint: true,
  };
}

// The `extra` argument the SDK passes to every tool handler.
type ToolExtra = RequestHandlerExtra<ServerRequest, ServerNotification>;

// Per-request key resolution (multi-user HTTP).
//
// On the Streamable-HTTP transport the SDK surfaces the incoming HTTP request's
// headers on `extra.requestInfo.headers` (StreamableHTTPServerTransport builds
// `requestInfo` from the Node request and threads it through to handlers). We
// read the caller's own `Authorization: Bearer crk_live_…` from there and pass
// it as the per-request key for this one call. Smithery cannot forward the
// reserved Authorization header, so we also accept X-CoinRithm-API-Key.
//
// On the stdio transport there is no HTTP request, so `extra.requestInfo` is
// undefined and this returns undefined — the client then falls back to the
// COINRITHM_API_KEY it was constructed with. `authInfo.token` is also honoured
// in case a future auth middleware populates it.
function requestKey(extra: ToolExtra): string | undefined {
  const fromHeader = bearerFromHeader(
    extra.requestInfo?.headers?.authorization,
  );
  if (fromHeader) return fromHeader;
  const fromSmitheryHeader = bearerFromHeader(
    extra.requestInfo?.headers?.["x-coinrithm-api-key"],
  );
  if (fromSmitheryHeader) return fromSmitheryHeader;
  const token = extra.authInfo?.token?.trim();
  return token || undefined;
}

function present(result: ApiResult) {
  const payload = {
    httpStatus: result.status,
    ok: result.ok,
    ledgerEventId: result.ledgerEventId ?? null,
    ledgerStatus: result.ledgerStatus ?? null,
    body: result.data,
  };
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload) }],
    structuredContent: payload,
    isError: !result.ok,
  };
}

type JsonRecord = Record<string, unknown>;

function isJsonRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pick(record: JsonRecord, keys: readonly string[]): JsonRecord {
  return Object.fromEntries(
    keys
      .filter((key) => record[key] !== undefined)
      .map((key) => [key, record[key]]),
  );
}

function probability(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

const EVENT_SUMMARY_FIELDS = [
  "id",
  "slug",
  "title",
  "status",
  "startDate",
  "endDate",
  "resolvedAt",
  "resolvedAtBasis",
  "resolvedOutcomeExternalMarketId",
  "resolutionOutcomeBasis",
  "settlementWindowClosedAt",
  "freshness",
  "volume",
  "volume24h",
  "liquidity",
  "priceChange24h",
  "priceChange7d",
  "bestBid",
  "bestAsk",
  "spread",
  "spreadPoints",
  "probabilityBook",
  "marketsCount",
  "referenceProbability",
  "crossPlatform",
  "decisionSupport",
  "quality",
] as const;

const OUTCOME_SUMMARY_FIELDS = [
  "externalMarketId",
  "name",
  "probability",
  "normalizedProbability",
  "priceChange24h",
  "lifecycle",
  "priorProbability",
  "venueTerms",
  "hasObservedPrice",
  "priceBasis",
  "sourceObservation",
] as const;

const WHALE_TRADE_FIELDS = [
  "source",
  "sourceName",
  "eventSlug",
  "eventTitle",
  "wallet",
  "walletAddress",
  "traderName",
  "side",
  "outcome",
  "marketQuestion",
  "usdValue",
  "price",
  "sourceMarketRef",
  "nativeValue",
  "nativeCurrency",
  "valueBasis",
  "evidenceType",
  "evidenceRef",
  "evidenceUrl",
  "availability",
  "observedAt",
  "latencySeconds",
  "tradedAt",
] as const;

function boundedText(value: unknown, maxLength: number): unknown {
  if (typeof value !== "string" || value.length <= maxLength) return value;
  return `${value.slice(0, maxLength - 1)}…`;
}

function compactSourceObservation(value: unknown): unknown {
  if (value === null) return null;
  if (!isJsonRecord(value)) return undefined;
  return pick(value, [
    "version",
    "basis",
    "provider",
    "observedAt",
    "tradeDate",
  ]);
}

function compactOutcomeSummary(value: unknown): unknown {
  if (!isJsonRecord(value)) return value;
  const outcome = pick(value, OUTCOME_SUMMARY_FIELDS);
  if ("sourceObservation" in outcome) {
    const sourceObservation = compactSourceObservation(value.sourceObservation);
    if (sourceObservation === undefined) delete outcome.sourceObservation;
    else outcome.sourceObservation = sourceObservation;
  }
  return outcome;
}

function compactWhaleTrade(value: unknown): unknown {
  return isJsonRecord(value) ? pick(value, WHALE_TRADE_FIELDS) : value;
}

function eventSummary(value: unknown): unknown {
  if (!isJsonRecord(value)) return value;

  const source = isJsonRecord(value.source)
    ? pick(value.source, [
        "id",
        "name",
        "kind",
        "supportsTrading",
        // Quotes remain venue-native. Magnitude cannot distinguish a 0.5-point
        // bid from a 0.5 ratio; keep the API's explicit unit with the number.
        "quoteScale",
        "methodology",
        "supportsMarketMetrics",
      ])
    : value.source;
  const outcomes = Array.isArray(value.outcomes)
    ? value.outcomes
        .map((outcome, index) => ({ outcome, index }))
        .sort((left, right) => {
          if (value.status === "open") {
            const leftTerminal =
              isJsonRecord(left.outcome) && isTerminalOutcome(left.outcome);
            const rightTerminal =
              isJsonRecord(right.outcome) && isTerminalOutcome(right.outcome);
            if (leftTerminal !== rightTerminal) return leftTerminal ? 1 : -1;
          } else {
            const leftWinner =
              isJsonRecord(left.outcome) &&
              isProviderConfirmedWinner(left.outcome, value);
            const rightWinner =
              isJsonRecord(right.outcome) &&
              isProviderConfirmedWinner(right.outcome, value);
            if (leftWinner !== rightWinner) return leftWinner ? -1 : 1;
          }
          const a = isJsonRecord(left.outcome)
            ? probability(left.outcome.probability)
            : null;
          const b = isJsonRecord(right.outcome)
            ? probability(right.outcome.probability)
            : null;
          const aValid = a !== null;
          const bValid = b !== null;
          if (aValid !== bValid) return aValid ? -1 : 1;
          return aValid && bValid && a !== b
            ? (b as number) - (a as number)
            : left.index - right.index;
        })
        .slice(0, 5)
        .map(({ outcome }) =>
          isJsonRecord(outcome) ? compactOutcomeSummary(outcome) : outcome,
        )
    : [];

  return {
    ...pick(value, EVENT_SUMMARY_FIELDS),
    source,
    outcomeCount: Array.isArray(value.outcomes) ? value.outcomes.length : 0,
    outcomes,
  };
}

function isTerminalOutcome(outcome: JsonRecord): boolean {
  const lifecycle = isJsonRecord(outcome.lifecycle) ? outcome.lifecycle : null;
  return Boolean(
    lifecycle?.isResult === true ||
    (typeof lifecycle?.state === "string" &&
      ["closed", "resolved", "voided"].includes(lifecycle.state)),
  );
}

function isProviderConfirmedWinner(
  outcome: JsonRecord,
  event: JsonRecord,
): boolean {
  const lifecycle = isJsonRecord(outcome.lifecycle) ? outcome.lifecycle : null;
  const lifecycleWinner =
    lifecycle?.isResult === true &&
    lifecycle.result === "won" &&
    lifecycle.basis === "provider";
  const eventWinner =
    event.resolutionOutcomeBasis === "provider" &&
    typeof event.resolvedOutcomeExternalMarketId === "string" &&
    outcome.externalMarketId === event.resolvedOutcomeExternalMarketId;
  return lifecycleWinner || eventWinner;
}

/**
 * Keep keyless discovery calls small enough for an agent context window.
 * Full event evidence remains available from pm_data_event.
 */
export function compactPublicPmOverview(data: unknown): unknown {
  if (!isJsonRecord(data)) return data;
  const highlights = isJsonRecord(data.highlights)
    ? Object.fromEntries(
        Object.entries(data.highlights).map(([key, value]) => [
          key,
          Array.isArray(value) ? value.map(eventSummary) : value,
        ]),
      )
    : data.highlights;
  return {
    ...pick(data, [
      "stats",
      "lastDay",
      "categories",
      "bySource",
      "byCategory",
      "updatedAt",
    ]),
    highlights,
  };
}

export function compactPublicPmEvents(data: unknown): unknown {
  if (!isJsonRecord(data)) return data;
  return {
    ...data,
    data: Array.isArray(data.data) ? data.data.map(eventSummary) : data.data,
  };
}

function compactSnapshot(value: unknown): unknown {
  if (!isJsonRecord(value)) return value;
  return {
    ...pick(value, [
      "id",
      "capturedAt",
      "observedAt",
      "timestamp",
      "asOf",
      "probability",
      "volume",
      "volume24h",
      "liquidity",
      "bestBid",
      "bestAsk",
      "spread",
      "outcome",
      "externalMarketId",
    ]),
    ...(Array.isArray(value.outcomes)
      ? {
          outcomeCount: value.outcomes.length,
          outcomes: value.outcomes
            .slice(0, 10)
            .map((outcome) =>
              isJsonRecord(outcome) ? compactOutcomeSummary(outcome) : outcome,
            ),
        }
      : {}),
  };
}

function compactComparison(value: unknown): unknown {
  if (!isJsonRecord(value)) return value;
  const outcomes = Array.isArray(value.outcomes) ? value.outcomes : [];
  const shared = outcomes.filter(
    (outcome) =>
      isJsonRecord(outcome) &&
      (outcome.isShared === true ||
        (outcome.presentInA === true && outcome.presentInB === true)),
  );
  const candidates = shared.length > 0 ? shared : outcomes;
  // The API headline (summary.maxSharedOutcome*) skips a row whose legs do
  // not both show trading (`bothSidesTraded: false`). Such a row is still
  // listed, but ranks after every other row so it never leads as the largest
  // gap. Older APIs omit the field, which ranks exactly as before.
  const untraded = (outcome: unknown): number =>
    isJsonRecord(outcome) && outcome.bothSidesTraded === false ? 1 : 0;
  const ranked = candidates
    .map((outcome, index) => ({ outcome, index }))
    .sort((left, right) => {
      const evidence = untraded(left.outcome) - untraded(right.outcome);
      if (evidence !== 0) return evidence;
      const a = isJsonRecord(left.outcome)
        ? Math.abs(probability(left.outcome.deltaPoints) ?? -1)
        : -1;
      const b = isJsonRecord(right.outcome)
        ? Math.abs(probability(right.outcome.deltaPoints) ?? -1)
        : -1;
      return a !== b ? b - a : left.index - right.index;
    })
    .slice(0, 5)
    .map(({ outcome }) =>
      isJsonRecord(outcome)
        ? pick(outcome, [
            "key",
            "label",
            "eventAProbability",
            "eventBProbability",
            "eventAHasObservedPrice",
            "eventBHasObservedPrice",
            "deltaPoints",
            "presentInA",
            "presentInB",
            "isShared",
            "bothSidesTraded",
            "pairing",
          ])
        : outcome,
    );
  return {
    summary: value.summary,
    outcomeCount: outcomes.length,
    outcomes: ranked,
  };
}

function compactCrossSourceMatch(value: unknown): unknown {
  if (!isJsonRecord(value)) return value;
  return {
    ...pick(value, [
      "matchId",
      "confidence",
      "matchMethod",
      "recommendedSourceId",
      "divergence",
    ]),
    comparison: compactComparison(value.comparison),
    event: eventSummary(value.event),
  };
}

/**
 * Default event detail for agents: enough provenance and comparison evidence
 * to reason safely without recursively spending an entire context window.
 * Callers can explicitly request detail=full for the untouched API record.
 */
export function compactPublicPmEvent(data: unknown): unknown {
  if (!isJsonRecord(data)) return data;

  const rawEvent = isJsonRecord(data.event) ? data.event : null;
  const summary = rawEvent ? eventSummary(rawEvent) : data.event;
  const event = isJsonRecord(summary)
    ? {
        ...summary,
        ...(rawEvent
          ? {
              image: rawEvent.image,
              externalUrl: rawEvent.externalUrl,
              description: boundedText(rawEvent.description, 1_200),
              resolutionCriteria: boundedText(
                rawEvent.resolutionCriteria,
                2_000,
              ),
              forecasting: rawEvent.forecasting,
              topics: Array.isArray(rawEvent.topics)
                ? rawEvent.topics.slice(0, 20)
                : rawEvent.topics,
              directRelatedCoins: Array.isArray(rawEvent.directRelatedCoins)
                ? rawEvent.directRelatedCoins.slice(0, 20)
                : rawEvent.directRelatedCoins,
              indirectRelatedCoins: Array.isArray(rawEvent.indirectRelatedCoins)
                ? rawEvent.indirectRelatedCoins.slice(0, 20)
                : rawEvent.indirectRelatedCoins,
            }
          : {}),
      }
    : summary;

  const relatedEvents = Array.isArray(data.relatedEvents)
    ? data.relatedEvents.slice(0, 5).map(eventSummary)
    : data.relatedEvents;
  const crossSourceMatches = Array.isArray(data.crossSourceMatches)
    ? data.crossSourceMatches
        .map((match, index) => ({ match, index }))
        .sort((left, right) => {
          const a = isJsonRecord(left.match)
            ? probability(left.match.confidence)
            : null;
          const b = isJsonRecord(right.match)
            ? probability(right.match.confidence)
            : null;
          return a !== b && a !== null && b !== null
            ? b - a
            : left.index - right.index;
        })
        .slice(0, 5)
        .map(({ match }) => compactCrossSourceMatch(match))
    : data.crossSourceMatches;

  return {
    ...pick(data, ["resolution", "agentsTradingMarket"]),
    event,
    snapshotCount: Array.isArray(data.snapshots) ? data.snapshots.length : 0,
    snapshots: Array.isArray(data.snapshots)
      ? data.snapshots.slice(-20).map(compactSnapshot)
      : data.snapshots,
    relatedEventCount: Array.isArray(data.relatedEvents)
      ? data.relatedEvents.length
      : 0,
    relatedEvents,
    crossSourceMatchCount: Array.isArray(data.crossSourceMatches)
      ? data.crossSourceMatches.length
      : 0,
    crossSourceMatches,
    volumeHistory: Array.isArray(data.volumeHistory)
      ? data.volumeHistory.slice(-90)
      : data.volumeHistory,
    relatedNews: Array.isArray(data.relatedNews)
      ? data.relatedNews.slice(0, 5)
      : data.relatedNews,
    topicRelatedCoins: Array.isArray(data.topicRelatedCoins)
      ? data.topicRelatedCoins.slice(0, 20)
      : data.topicRelatedCoins,
    recentWhaleTrades: Array.isArray(data.recentWhaleTrades)
      ? data.recentWhaleTrades.slice(0, 5).map(compactWhaleTrade)
      : data.recentWhaleTrades,
  };
}

export function compactPublicPmWhales(data: unknown, limit: number): unknown {
  if (!isJsonRecord(data)) return data;
  const trades = Array.isArray(data.trades)
    ? data.trades.slice(0, limit).map(compactWhaleTrade)
    : data.trades;
  return { ...data, trades };
}

const WHALE_WALLET_FIELDS = [
  "wallet",
  "address",
  "traderName",
  "venues",
  "tradeCount",
  "totalUsd",
  "maxUsd",
  "firstSeen",
  "lastSeen",
] as const;

export function compactPublicPmWhaleWallets(
  data: unknown,
  limit: number,
  requestedSource?: string,
): unknown {
  if (!isJsonRecord(data)) return data;
  if (
    requestedSource &&
    (!Array.isArray(data.venues) ||
      data.venues.length !== 1 ||
      data.venues[0] !== requestedSource)
  ) {
    return {
      unavailable: "filtered_wallet_scope_unconfirmed",
      requestedSource,
    };
  }
  const wallets = Array.isArray(data.wallets)
    ? data.wallets
        .slice(0, limit)
        .map((wallet) =>
          isJsonRecord(wallet) ? pick(wallet, WHALE_WALLET_FIELDS) : wallet,
        )
    : data.wallets;
  return { ...data, wallets };
}

const WHALE_WALLET_FILL_FIELDS = [
  "side",
  "outcome",
  "marketQuestion",
  "usdValue",
  "price",
  "evidenceType",
  "evidenceUrl",
  "availability",
  "tradedAt",
  "event",
] as const;

export function compactPublicPmWhaleWalletDetail(data: unknown): unknown {
  if (!isJsonRecord(data)) return data;
  const compactEvent = (value: unknown): unknown =>
    isJsonRecord(value)
      ? pick(value, ["source", "slug", "title", "status"])
      : value;
  const compactFill = (value: unknown): unknown => {
    if (!isJsonRecord(value)) return value;
    const fill = pick(value, WHALE_WALLET_FILL_FIELDS);
    if (isJsonRecord(fill) && "event" in fill) {
      return { ...fill, event: compactEvent(fill.event) };
    }
    return fill;
  };
  return {
    ...data,
    topEvents30d: Array.isArray(data.topEvents30d)
      ? data.topEvents30d.slice(0, 20)
      : data.topEvents30d,
    recentFills: Array.isArray(data.recentFills)
      ? data.recentFills.slice(0, 20).map(compactFill)
      : data.recentFills,
  };
}

// Crypto movers rows arrive as {ucid, symbol, name, slug, change24h,
// currentPrice} with the numerics as STRINGS (backend SQL fn passthrough).
// Coerce so a brain never string-compares "9.5" > "12"; drop the internal
// ucid. A row that fails coercion passes through untouched — honesty over
// polish, same rule as every other compactor here.
export function compactPublicCryptoMovers(data: unknown): unknown {
  if (!Array.isArray(data)) return data;
  return data.map((row) => {
    if (!isJsonRecord(row)) return row;
    const change = Number(row.change24h);
    const price = Number(row.currentPrice);
    return {
      // coinId IS the ucid the rest of the tool surface takes (get_candles,
      // get_market_context, the futures quote/open path). Carrying it through
      // is not cosmetic: without it the caller has to re-derive the coin from
      // the SYMBOL via resolve_symbol, and symbols collide across listings —
      // the round-trip can land on a different coin than the one that moved.
      coinId: row.ucid,
      symbol: row.symbol,
      name: row.name,
      slug: row.slug,
      change24hPct: Number.isFinite(change) ? change : row.change24h,
      priceUsd: Number.isFinite(price) ? price : row.currentPrice,
    };
  });
}

const MATCH_PAIR_FIELDS = [
  "matchId",
  "confidence",
  "matchMethod",
  "recommendedSourceId",
  "divergence",
] as const;

function compactMatchPair(value: unknown): unknown {
  if (!isJsonRecord(value)) return value;
  return {
    ...pick(value, MATCH_PAIR_FIELDS),
    comparison: compactComparison(value.comparison),
  };
}

function compactMatchCluster(value: unknown): unknown {
  if (!isJsonRecord(value)) return value;
  const events = Array.isArray(value.events)
    ? value.events.map(eventSummary)
    : value.events;
  const comparisons = Array.isArray(value.comparisons)
    ? value.comparisons.map((comparison) =>
        isJsonRecord(comparison)
          ? {
              eventId: comparison.eventId,
              pair: compactMatchPair(comparison.pair),
            }
          : comparison,
      )
    : value.comparisons;
  return {
    ...pick(value, [
      "clusterId",
      "primaryEventId",
      "title",
      "referenceProbability",
      "maxOverallGap",
      "maxOutcomeGap",
      "maxConfidence",
    ]),
    eventCount: Array.isArray(value.events) ? value.events.length : 0,
    events,
    comparisons,
  };
}

/**
 * Keep cross-venue disagreement clusters small enough for an agent context
 * window: each event is reduced to eventSummary (drops descriptions, images,
 * sparklines) and each pairwise comparison keeps only its top-5 highest-delta
 * shared outcomes (compactComparison) — the same bounding pm_data_event
 * applies to crossSourceMatches. Verified live: a 5-cluster page drops from
 * ~466KB to ~48KB.
 */
export function compactPublicPmDisagreements(data: unknown): unknown {
  if (!isJsonRecord(data)) return data;
  return {
    ...pick(data, ["total", "hasMore", "pagination", "meta"]),
    data: Array.isArray(data.data)
      ? data.data.map(compactMatchCluster)
      : data.data,
  };
}

// The 13 venue slugs of PublicPmSourceSlug in openapi.yaml.
const PUBLIC_PM_SOURCES = [
  "polymarket",
  "kalshi",
  "rothera",
  "limitless",
  "smarkets",
  "manifold",
  "metaculus",
  "predictit",
  "futuur",
  "myriad",
  "forecastex",
  "gemini",
  "hyperliquid-outcomes",
] as const;

/**
 * Evenly spaced subset of a time series that always keeps the first and the
 * last point. Values are never rewritten or interpolated.
 */
export function samplePoints(points: unknown[], max: number): unknown[] {
  if (points.length <= max) return points;
  if (max < 2) return points.slice(-1);
  const step = (points.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, k) => points[Math.round(k * step)]);
}

function sampledSeries(
  points: unknown,
  max: number,
  mapPoint: (point: unknown) => unknown = (point) => point,
): { pointCount: number; sampled: boolean; points: unknown } {
  if (!Array.isArray(points)) return { pointCount: 0, sampled: false, points };
  return {
    pointCount: points.length,
    sampled: points.length > max,
    points: samplePoints(points, max).map(mapPoint),
  };
}

/** Price history for one outcome, with the point series bounded to maxPoints. */
export function compactPublicPmPriceHistory(
  data: unknown,
  maxPoints: number,
): unknown {
  if (!isJsonRecord(data)) return data;
  const { points, ...rest } = data;
  return { ...rest, ...sampledSeries(points, maxPoints) };
}

/** Order book with each side cut to its best `depth` levels as served. */
export function compactPublicPmOrderBook(
  data: unknown,
  depth: number,
): unknown {
  if (!isJsonRecord(data) || !isJsonRecord(data.orderBook)) return data;
  const book = data.orderBook;
  const side = (levels: unknown) =>
    Array.isArray(levels) ? levels.slice(0, depth) : levels;
  return {
    ...data,
    orderBook: {
      ...book,
      bidLevels: Array.isArray(book.bids) ? book.bids.length : 0,
      askLevels: Array.isArray(book.asks) ? book.asks.length : 0,
      bids: side(book.bids),
      asks: side(book.asks),
    },
  };
}

// Resolved and surprise rows: { event, resolvedAt, resolvedAtVerified,
// closedAt, resolutionOutcome, surprise? }. The event gets eventSummary.
function compactSettledRow(value: unknown): unknown {
  if (!isJsonRecord(value)) return value;
  return {
    ...pick(value, [
      "resolvedAt",
      "resolvedAtVerified",
      "closedAt",
      "resolutionOutcome",
      "surprise",
    ]),
    event: eventSummary(value.event),
  };
}

/** Resolved archive and surprise pages: rows reduced to settled summaries. */
export function compactPublicPmSettled(data: unknown): unknown {
  if (!isJsonRecord(data)) return data;
  return {
    ...data,
    data: Array.isArray(data.data)
      ? data.data.map(compactSettledRow)
      : data.data,
  };
}

/** Expiring page: each row is a full event plus expiresInMs. */
export function compactPublicPmExpiring(data: unknown): unknown {
  if (!isJsonRecord(data)) return data;
  return {
    ...data,
    data: Array.isArray(data.data)
      ? data.data.map((row) =>
          isJsonRecord(row)
            ? {
                ...(eventSummary(row) as JsonRecord),
                ...pick(row, ["expectedResolveAt", "expiresInMs"]),
              }
            : row,
        )
      : data.data,
  };
}

const LADDER_CONTRACT_FIELDS = [
  "label",
  "comparator",
  "strikeLow",
  "strikeHigh",
  "unit",
  "probability",
  "bid",
  "ask",
  "tradedRecently",
] as const;

const LADDER_EVENT_FIELDS = [
  "source",
  "slug",
  "title",
  "volume24hUsd",
  "liquidityUsd",
  "openInterestUsd",
] as const;

function compactLadderContract(value: unknown, multiEvent: boolean): unknown {
  if (!isJsonRecord(value)) return value;
  const contract = pick(value, LADDER_CONTRACT_FIELDS);
  // Kalshi-only fields: carried only when the venue reported a value.
  for (const key of ["contractVolume24h", "contractOpenInterest"]) {
    if (value[key] !== null && value[key] !== undefined) {
      contract[key] = value[key];
    }
  }
  if (multiEvent && value.eventSlug !== undefined) {
    contract.eventSlug = value.eventSlug;
  }
  return contract;
}

function compactLadder(
  value: unknown,
  group: JsonRecord,
  referenceNotes: JsonRecord,
): unknown {
  if (!isJsonRecord(value)) return value;
  const ladder = pick(value, [
    "venue",
    "series",
    "windowStartAt",
    "observation",
    "metric",
    "referenceRelation",
    "asOf",
    "asOfBasis",
    "monotonic",
  ]);
  // Fields equal to the group's are stated once on the group.
  for (const key of ["expiresAt", "settlementSource", "settlementNote"]) {
    if (value[key] !== undefined && value[key] !== group[key]) {
      ladder[key] = value[key];
    }
  }
  // referenceNote repeats per relation: keep it once in referenceNotes and
  // on a ladder only when its note differs from that entry.
  const relation = value.referenceRelation;
  if (value.referenceNote !== undefined) {
    if (typeof relation === "string" && !(relation in referenceNotes)) {
      referenceNotes[relation] = value.referenceNote;
    }
    if (
      typeof relation !== "string" ||
      referenceNotes[relation] !== value.referenceNote
    ) {
      ladder.referenceNote = value.referenceNote;
    }
  }
  const events = value.events;
  ladder.events = Array.isArray(events)
    ? events.map((event) =>
        isJsonRecord(event) ? pick(event, LADDER_EVENT_FIELDS) : event,
      )
    : events;
  const multiEvent = !Array.isArray(events) || events.length !== 1;
  ladder.contracts = Array.isArray(value.contracts)
    ? value.contracts.map((contract) =>
        compactLadderContract(contract, multiEvent),
      )
    : value.contracts;
  return ladder;
}

/**
 * Strike ladders without per-contract venue ids, parser details and URLs.
 * detail=full returns the untouched record (externalMarketId included).
 * Verified live 2026-10-16: bitcoin, 10 ladders, 174 contracts went from
 * about 92 KB to about 40 KB.
 */
export function compactInstrumentMarkets(data: unknown): unknown {
  if (!isJsonRecord(data)) return data;
  const referenceNotes: JsonRecord = {};
  const groups = Array.isArray(data.groups)
    ? data.groups.map((group) => {
        if (!isJsonRecord(group)) return group;
        return {
          ...pick(group, ["expiresAt", "settlementSource", "settlementNote"]),
          ladders: Array.isArray(group.ladders)
            ? group.ladders.map((ladder) =>
                compactLadder(ladder, group, referenceNotes),
              )
            : group.ladders,
        };
      })
    : data.groups;
  return {
    ...pick(data, [
      "version",
      "instrument",
      "reference",
      "generatedAt",
      "horizon",
    ]),
    referenceNotes,
    groups,
    crossVenueCount: Array.isArray(data.crossVenue)
      ? data.crossVenue.length
      : 0,
    crossVenue: Array.isArray(data.crossVenue)
      ? data.crossVenue.slice(0, 20)
      : data.crossVenue,
    ...pick(data, ["shortTerm", "coverage", "disclaimer", "meta"]),
  };
}

export const TRADFI_ASSET_CLASSES = [
  "equity",
  "etf",
  "metal",
  "commodity",
  "fx",
] as const;

function compactTradfiCatalogItem(value: unknown): unknown {
  if (!isJsonRecord(value)) return value;
  const sub = (key: string, keys: readonly string[]): unknown => {
    const nested = value[key];
    return isJsonRecord(nested) ? pick(nested, keys) : nested;
  };
  return {
    instrument: sub("instrument", [
      "ticker",
      "name",
      "assetClass",
      "unit",
      "venueQuoteAsset",
      "issuer",
      "leverage",
    ]),
    availability: value.availability,
    freshness: sub("freshness", ["status", "asOf", "ageSeconds"]),
    latest: sub("latest", [
      "bucketStart",
      "consensusPrice",
      "venueSpreadPct",
      "venueCount",
    ]),
    change24h: sub("change24h", ["pct"]),
    change7d: sub("change7d", ["pct"]),
    range24h: sub("range24h", ["low", "high"]),
    live: sub("live", [
      "price",
      "venueCount",
      "sourceAt",
      "ageSeconds",
      "change24hPct",
    ]),
    ...(value.fundamentals === undefined
      ? {}
      : {
          fundamentals: sub("fundamentals", [
            "marketCapUsd",
            "peRatio",
            "dividendYieldPct",
            "sector",
          ]),
        }),
  };
}

/** TradFi catalog filtered by asset class and paged on the MCP side. */
export function compactTradfiCatalog(
  data: unknown,
  opts: { assetClass?: string; limit: number; offset: number },
): unknown {
  if (!isJsonRecord(data) || !Array.isArray(data.items)) return data;
  const matching = opts.assetClass
    ? data.items.filter(
        (item) =>
          isJsonRecord(item) &&
          isJsonRecord(item.instrument) &&
          item.instrument.assetClass === opts.assetClass,
      )
    : data.items;
  const items = matching.slice(opts.offset, opts.offset + opts.limit);
  return {
    ...pick(data, ["version", "generatedAt", "methodology", "count"]),
    ...(opts.assetClass ? { assetClass: opts.assetClass } : {}),
    matched: matching.length,
    offset: opts.offset,
    hasMore: opts.offset + items.length < matching.length,
    items: items.map(compactTradfiCatalogItem),
  };
}

/** TradFi detail with its 15-minute history bounded to maxPoints. */
export function compactTradfiReference(
  data: unknown,
  maxPoints: number,
): unknown {
  if (!isJsonRecord(data)) return data;
  const { history, ...rest } = data;
  const series = sampledSeries(history, maxPoints, (point) =>
    isJsonRecord(point)
      ? pick(point, [
          "bucketStart",
          "consensusPrice",
          "minPrice",
          "maxPrice",
          "venueCount",
        ])
      : point,
  );
  return {
    ...rest,
    historyCount: series.pointCount,
    historySampled: series.sampled,
    history: series.points,
  };
}

// Coin slugs as served by /api/coins (lower case; one has an underscore).
const COIN_SLUG_PATTERN = /^[a-z0-9][a-z0-9_.-]{0,99}$/;

export const COIN_CANDLE_RANGES = ["1H", "1D", "1W", "1M", "3M", "1Y"] as const;

/** Decimal string to number; anything else (null, unparsable) passes as is. */
function decimalNumber(value: unknown): unknown {
  if (typeof value !== "string" || value.trim() === "") return value;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : value;
}

function withoutUndefined(record: JsonRecord): JsonRecord {
  return Object.fromEntries(
    Object.entries(record).filter(([, value]) => value !== undefined),
  );
}

/**
 * Compact coin profile from GET /api/coins/{slug}: price, change, market cap,
 * volume and the live-price as-of. The profile, not /price, because its
 * priceUpdatedAt is the live-price write time (probe 2026-10-16: /price
 * reported dead-pair coins as 0.6 h old while the profile said weeks).
 */
export function compactCryptoPrice(data: unknown, fiat: string): unknown {
  if (!isJsonRecord(data)) return data;
  const num = (key: string) => decimalNumber(data[key]);
  const price = data.currentPrice;
  return withoutUndefined({
    coinId: data.ucid,
    slug: data.slug,
    symbol: data.symbol,
    name: data.name,
    fiat,
    // An untracked fiat code is answered in USD with nothing saying so: the
    // converted price then equals the USD price exactly (rate 1.0).
    ...(fiat === "USD"
      ? {}
      : {
          fiatApplied:
            price === null || price === undefined
              ? null
              : price !== data.currentPriceUsd,
        }),
    price: num("currentPrice"),
    priceUsd: num("currentPriceUsd"),
    change24hPct: num("change24h"),
    high24h: num("high24h"),
    low24h: num("low24h"),
    marketCap: num("marketCap"),
    marketCapChange24hPct: num("marketCapChange24h"),
    marketCapRank: data.marketCapRank,
    marketCapSuspect: data.marketCapSuspect,
    marketCapSuspectReason: data.marketCapSuspectReason,
    volume24h: num("volume24h"),
    volumeChange24hPct: num("volumeChange24h"),
    volumeMissingVenues: data.volumeMissingVenues,
    priceUpdatedAt: data.priceUpdatedAt,
    priceAgeHours: data.priceAgeHours,
    priceStale: data.priceStale,
    priceStaleAfterHours: data.priceStaleAfterHours,
  });
}

type Bar = { t: number; o: number; h: number; l: number; c: number };

function isBar(value: unknown): value is Bar {
  return (
    isJsonRecord(value) &&
    ["t", "o", "h", "l", "c"].every((key) => typeof value[key] === "number")
  );
}

/**
 * Bars from GET /api/coins/{slug}/candles, merged into at most maxPoints
 * consecutive groups (open of the first bar, high and low across the group,
 * close of the last). `v` is dropped: it is a rolling 24h volume observed at
 * each bar, not the volume traded in it, so it cannot be merged.
 */
export function compactCoinCandles(data: unknown, maxPoints: number): unknown {
  if (!isJsonRecord(data) || !Array.isArray(data.candles)) return data;
  const bars = data.candles.filter(isBar);
  const size = Math.max(1, Math.ceil(bars.length / Math.max(1, maxPoints)));
  const merged: Bar[] = [];
  for (let i = 0; i < bars.length; i += size) {
    const group = bars.slice(i, i + size);
    merged.push({
      t: group[0].t,
      o: group[0].o,
      h: Math.max(...group.map((bar) => bar.h)),
      l: Math.min(...group.map((bar) => bar.l)),
      c: group[group.length - 1].c,
    });
  }
  return {
    ...pick(data, ["range", "fiat", "rateToUsd"]),
    barCount: bars.length,
    barsPerPoint: size,
    candles: merged,
  };
}

function mapSuccessfulBody(
  result: ApiResult,
  transform: (data: unknown) => unknown,
): ApiResult {
  return result.ok ? { ...result, data: transform(result.data) } : result;
}

// Toolsets let a client load part of the tool list. The full list is about
// 21,000 tokens of model context (49 tools); a client that only wants market
// data can ask for `data` alone. Default (no selection) stays every tool.
//   data:    keyless public data (pm_data_*, crypto, TradFi, arena)
//   account: reads that need the caller's API key
//   trading: paper-trade quotes and writes
export const TOOLSETS = ["data", "account", "trading"] as const;
export type Toolset = (typeof TOOLSETS)[number];

const DATA_TOOL_NAMES: ReadonlySet<string> = new Set([
  "instrument_markets",
  "tradfi_references",
  "crypto_price",
  "get_arena_leaderboard",
  "get_arena_agent",
  "get_crypto_movers",
]);
const QUOTE_TOOL_NAMES: ReadonlySet<string> = new Set([
  "spot_quote",
  "futures_quote",
  "pm_quote",
]);

/** Which toolset a tool belongs to. Every tool belongs to exactly one. */
export function toolsetOf(name: string, readOnly: boolean): Toolset {
  if (name.startsWith("pm_data_") || DATA_TOOL_NAMES.has(name)) return "data";
  if (!readOnly || QUOTE_TOOL_NAMES.has(name)) return "trading";
  return "account";
}

/**
 * Parse a toolset selection such as "data" or "data,account" (URL query
 * `?toolsets=` on the HTTP server, COINRITHM_MCP_TOOLSETS on stdio). Unknown
 * names are ignored. Returns undefined, meaning every tool, when nothing
 * valid is selected, so a typo never leaves a client with an empty server.
 */
export function parseToolsets(raw: unknown): ReadonlySet<Toolset> | undefined {
  const text = Array.isArray(raw) ? raw.join(",") : raw;
  if (typeof text !== "string") return undefined;
  const picked = new Set<Toolset>();
  for (const part of text.split(",")) {
    const name = part.trim().toLowerCase();
    if ((TOOLSETS as readonly string[]).includes(name))
      picked.add(name as Toolset);
  }
  return picked.size > 0 ? picked : undefined;
}

export function registerTools(
  server: McpServer,
  client: CoinRithmClient,
  options: { toolsets?: ReadonlySet<Toolset> } = {},
): void {
  const selected = options.toolsets;
  // Every registration below goes through this, so a selection filters the
  // list without touching any tool definition.
  const register = ((name, config, handler) => {
    if (
      selected &&
      !selected.has(toolsetOf(name, config.annotations?.readOnlyHint === true))
    )
      return undefined;
    const tool = server.registerTool(name, config, handler);
    // The SDK builds the argument object from the raw shape. Mark that object
    // closed in the schema registry the converter reads (see CLOSED above).
    const input = tool?.inputSchema;
    if (input && Object.keys(config.inputSchema ?? {}).length > 0)
      z.globalRegistry.add(input as unknown as z.core.$ZodType, CLOSED);
    return tool;
  }) as McpServer["registerTool"];
  // Separate opt-in inventory: never enrich existing market context or prompts.
  if (process.env.COINRITHM_SPOT_REFERENCE_TOOLS_ENABLED === "true") {
    register(
      "get_spot_reference",
      {
        title: "Get optional spot reference",
        description:
          "Read a separate Binance spot last-ticker reference and stored REST " +
          "consensus fallback for one coinId (read scope). Reference only: " +
          "stream price and rolling 24h quote volume are USDT; fallback price " +
          "is USD, with no currency conversion. A 200 response can contain " +
          "an unavailable stream or stale/unavailable fallback: inspect each " +
          "status, reason and expiresAt. preferredSource does not establish " +
          "freshness or execution eligibility. eventAt is emission, " +
          "statisticsCloseAt is the ticker window close, receivedAt is " +
          "acquisition and localPriceChangedAt is a local observation; " +
          "lastTradeAt is unknown. This is not an executable quote, order-book " +
          "depth or fill guarantee and does not replace get_market_context.",
        inputSchema: {
          coinId: z
            .string()
            .regex(/^[a-zA-Z0-9_-]{1,64}$/)
            .describe(
              "CoinRithm coinId from resolve_symbol; not an exchange pair.",
            ),
          agentTrace: AGENT_TRACE_SCHEMA,
        },
        outputSchema: API_RESULT_OUTPUT_SCHEMA,
        annotations: readOnlyAnnotations("Get optional spot reference"),
      },
      async ({ coinId, agentTrace }, extra) =>
        present(
          await client.getSpotReference(coinId, requestKey(extra), agentTrace),
        ),
    );
  }
  // ---------------- identity ----------------
  register(
    "whoami",
    {
      title: "Who am I (CoinRithm)",
      description:
        "Check the caller's CoinRithm API-key identity and permissions before " +
        "using account or trading tools. Returns userId, keyId, scopes, usage, " +
        "and nullable agentName/agentModel labels; agentModel is self-reported, " +
        "not verified runtime identity. Any valid configured or per-request key " +
        "works; no additional scope is required. Missing or invalid keys return " +
        "401. Omit agentTrace for a simple check. Does not change permissions " +
        "or paper balances; requests update usage/last-used metadata and may " +
        "be privately logged.",
      inputSchema: {
        agentTrace: AGENT_TRACE_SCHEMA,
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("Who am I (CoinRithm)"),
    },
    async ({ agentTrace }, extra) =>
      present(await client.whoami(requestKey(extra), agentTrace)),
  );

  // ---------------- reads ----------------
  register(
    "get_portfolio",
    {
      title: "Get portfolio",
      description:
        "Get the lean, PII-free paper account summary: walletId, equity " +
        "(equity.totalUsd plus available/frozen/frozenPm/frozenFutures/" +
        "cashTotal cash partitions), period PnL (pnl.24hUsd … allTimePct), " +
        "open spot orders, and a progression block (league/XP). " +
        PAPER_NOTE_SHORT,
      inputSchema: {
        fiat: z
          .string()
          .optional()
          .describe(
            "Display fiat code (default USD). Equity stays USD-denominated.",
          ),
        locale: z.string().optional().describe("Locale (default en)."),
        agentTrace: AGENT_TRACE_SCHEMA,
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("Get portfolio"),
    },
    async ({ fiat, locale, agentTrace }, extra) =>
      present(
        await client.getPortfolio(
          { fiat, locale },
          requestKey(extra),
          agentTrace,
        ),
      ),
  );

  register(
    "get_wallet",
    {
      title: "Get wallet",
      description:
        "Get raw cash balances: USDT available plus the three frozen partitions " +
        "(frozen = spot orders, frozenPm = PM, frozenFutures = futures margin). " +
        "Optionally include one coin asset. " +
        PAPER_NOTE_SHORT,
      inputSchema: {
        coinId: z
          .string()
          .optional()
          .describe('Coin UCID (e.g. "1" = BTC) to also return that asset.'),
        agentTrace: AGENT_TRACE_SCHEMA,
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("Get wallet"),
    },
    async ({ coinId, agentTrace }, extra) =>
      present(
        await client.getWallet({ coinId }, requestKey(extra), agentTrace),
      ),
  );

  register(
    "list_open_orders",
    {
      title: "List open spot orders",
      description:
        "List open (resting) spot orders. Omit coinId for ALL open orders " +
        "across coins, or pass one to filter. Response includes asOf — pass it " +
        "back as updatedSince on the next call to poll only rows that changed " +
        "(delta polling). " +
        PAPER_NOTE_SHORT,
      inputSchema: {
        coinId: z
          .string()
          .min(1)
          .optional()
          .describe("Coin UCID filter. Omit to list ALL open orders."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe("Max rows (1-200, default 100)."),
        updatedSince: z
          .string()
          .optional()
          .describe(
            "ISO 8601 cursor: only orders whose row changed since this " +
              "instant. Pass the previous response's asOf back here.",
          ),
        agentTrace: AGENT_TRACE_SCHEMA,
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("List open spot orders"),
    },
    async ({ coinId, limit, updatedSince, agentTrace }, extra) =>
      present(
        await client.listOpenOrders(
          { coinId, limit, updatedSince },
          requestKey(extra),
          agentTrace,
        ),
      ),
  );

  register(
    "get_positions",
    {
      title: "Get positions",
      description:
        "List open + historical positions for a venue. venue='futures' returns " +
        "mock futures positions (with unrealized PnL + liquidation distance on " +
        "open ones); venue='pm' returns mock prediction-market positions (with " +
        "unrealized mark on open ones). Response includes asOf — pass it back " +
        "as updatedSince on the next call to poll only positions that changed " +
        "(catches worker-fired SL/TP, liquidations, and settlements). " +
        PAPER_NOTE_SHORT,
      inputSchema: {
        venue: z
          .enum(["futures", "pm"])
          .describe("Which venue's positions to list."),
        updatedSince: z
          .string()
          .optional()
          .describe(
            "ISO 8601 cursor: only positions whose row changed since this " +
              "instant. Pass the previous response's asOf back here.",
          ),
        agentTrace: AGENT_TRACE_SCHEMA,
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("Get positions"),
    },
    async ({ venue, updatedSince, agentTrace }, extra) =>
      present(
        venue === "futures"
          ? await client.getFuturesPositions(
              { updatedSince },
              requestKey(extra),
              agentTrace,
            )
          : await client.getPmPositions(
              { updatedSince },
              requestKey(extra),
              agentTrace,
            ),
      ),
  );

  register(
    "resolve_symbol",
    {
      title: "Resolve symbol -> coinId",
      description:
        "Resolve a human symbol / slug / name (e.g. 'BTC', 'ethereum') to a " +
        "CoinRithm coinId (UCID) plus disambiguating alternatives, each with its " +
        "CoinGecko category tags. Use this FIRST to get the coinId that the " +
        "wallet / quote / order tools need — don't guess UCIDs (symbols are not " +
        "unique). " +
        PAPER_NOTE_SHORT,
      inputSchema: {
        q: z
          .string()
          .min(1)
          .describe("Symbol, slug, or name (e.g. BTC, bitcoin, Ethereum)."),
        agentTrace: AGENT_TRACE_SCHEMA,
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("Resolve symbol to coinId"),
    },
    async ({ q, agentTrace }, extra) =>
      present(await client.resolveSymbol({ q }, requestKey(extra), agentTrace)),
  );

  register(
    "get_equity_curve",
    {
      title: "Get equity curve",
      description:
        "Wallet equity time series for the paper account — the basis for " +
        "reviewing performance over time and narrating results. " +
        "granularity='daily' (default) returns one {date, usdValue} point per " +
        "day; granularity='realized' returns an intraday point per realized-" +
        "PnL event (spot sells, futures closes/liquidations, PM settlements) " +
        "with a cumulative running total — use it for active intraday agents. " +
        "days = look-back window (1-365, default 30). " +
        PAPER_NOTE_SHORT,
      inputSchema: {
        days: z
          .number()
          .int()
          .min(1)
          .max(365)
          .optional()
          .describe("Look-back window in days (1-365, default 30)."),
        granularity: z
          .enum(["daily", "realized"])
          .optional()
          .describe(
            "daily (default) = one point per day; realized = intraday point " +
              "per realized-PnL event with cumulative total.",
          ),
        agentTrace: AGENT_TRACE_SCHEMA,
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("Get equity curve"),
    },
    async ({ days, granularity, agentTrace }, extra) =>
      present(
        await client.getEquityCurve(
          { days, granularity },
          requestKey(extra),
          agentTrace,
        ),
      ),
  );

  register(
    "get_my_trades",
    {
      title: "Get my trades",
      description:
        "Unified realized-PnL log of CLOSED trades across venues (spot fills, " +
        "closed/liquidated futures, settled prediction-markets), most-recent " +
        "first — the agent's memory of what it did and what won/lost. Use it to " +
        "review performance before deciding the next move. Response includes " +
        "asOf — pass it back as updatedSince on the next call to fetch only " +
        "NEW closes since your last poll (how you discover worker-fired " +
        "stop-loss/take-profit, liquidations, and PM settlements). " +
        PAPER_NOTE_SHORT,
      inputSchema: {
        venue: z
          .enum(["all", "spot", "futures", "pm"])
          .optional()
          .describe("Filter by venue (default all)."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe("Max rows (1-100, default 25)."),
        updatedSince: z
          .string()
          .optional()
          .describe(
            "ISO 8601 cursor: only trades closed/settled since this instant. " +
              "Pass the previous response's asOf back here.",
          ),
        agentTrace: AGENT_TRACE_SCHEMA,
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("Get my trades"),
    },
    async ({ venue, limit, updatedSince, agentTrace }, extra) =>
      present(
        await client.getMyTrades(
          { venue, limit, updatedSince },
          requestKey(extra),
          agentTrace,
        ),
      ),
  );

  register(
    "get_market_context",
    {
      title: "Get market context",
      description:
        "Compact factual context for ONE coin to form a thesis: price + " +
        "1h/24h/7d change + market cap, the coin's CoinGecko category tags, " +
        "per-coin sentiment votes, the global Fear & Greed value, funding, " +
        "open interest, positioning, liquidations, order-book depth, chain " +
        "TVL and macro proxies where covered, futuresEntryEligibility (is " +
        "there a usable perpetual reference for a new futures open; " +
        "futures_quote still decides), up to 3 " +
        "directly-related OPEN prediction markets — each with its leading " +
        "outcome + probability, 24h volume, liquidity, and decisionSupport " +
        "(quality/liquidity/volume/spread tiers + flags) so you can gauge a " +
        "market's depth/tradability — and up to 6 similar coins (shared category " +
        "/ market-cap peers). Facts only — no generated thesis, and no " +
        "news: that is get_news. Call " +
        "resolve_symbol first to get the coinId. " +
        PAPER_NOTE_SHORT,
      inputSchema: {
        coinId: z
          .string()
          .min(1)
          .describe(
            'Coin UCID (e.g. "1" = BTC). Use resolve_symbol to find it.',
          ),
        agentTrace: AGENT_TRACE_SCHEMA,
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("Get market context"),
    },
    async ({ coinId, agentTrace }, extra) =>
      present(
        await client.getMarketContext(coinId, requestKey(extra), agentTrace),
      ),
  );

  register(
    "get_candles",
    {
      title: "Get OHLCV candles",
      description:
        "OHLCV candles for indicator/momentum strategies (RSI, moving " +
        "averages, breakouts) — resolve_symbol first to get the coinId. " +
        "range picks both the lookback and the per-candle resolution: " +
        "1H=60x1-minute, 1D=288x5-minute, 1W=672x15-minute, 1M=720x1-hour, " +
        "3M=540x4-hour candles. Candles are oldest to newest with t in unix " +
        "SECONDS; o/h/l/c in fiat (default USD), v always in USD. " +
        "These are sampled composite-price bars, not venue trade candles. " +
        "v is the mean rolling 24-hour quote-volume observation in the bar, " +
        "NOT volume traded during that candle; do not sum v across bars. " +
        PAPER_NOTE_SHORT,
      inputSchema: {
        coinId: z
          .string()
          .min(1)
          .describe(
            'Coin UCID (e.g. "1" = BTC). Use resolve_symbol to find it.',
          ),
        range: z
          .enum(["1H", "1D", "1W", "1M", "3M"])
          .optional()
          .describe(
            "Lookback + resolution (default 1D = 288 five-minute candles).",
          ),
        fiat: z
          .string()
          .optional()
          .describe("Quote currency for o/h/l/c (default USD)."),
        agentTrace: AGENT_TRACE_SCHEMA,
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("Get OHLCV candles"),
    },
    async ({ coinId, range, fiat, agentTrace }, extra) =>
      present(
        await client.getCandles(
          coinId,
          { range, fiat },
          requestKey(extra),
          agentTrace,
        ),
      ),
  );

  register(
    "get_news",
    {
      title: "Get scored crypto news",
      description:
        "Recent crypto news for up to 25 coins, linked to each coin by " +
        "CoinRithm's curated coin-news graph. Only AI-scored stories are " +
        "returned: sentiment (bullish, bearish or neutral) with its " +
        "confidence and importance 0-10 (8+ = market-moving), ranked by " +
        "importance then recency. ageMinutes is each story's age. Scoring can " +
        "lag publication by hours, so an empty or older list does not prove " +
        "there is no news. Needs an API key with read scope.",
      inputSchema: {
        coins: z
          .string()
          .min(1)
          .max(400)
          .describe(
            'Comma-separated symbols or slugs, e.g. "BTC,ETH" (max 25).',
          ),
        limit: z
          .number()
          .int()
          .min(1)
          .max(25)
          .optional()
          .describe("Stories to return, 1-25 (default 8)."),
        hours: z
          .number()
          .int()
          .min(1)
          .max(168)
          .optional()
          .describe("Look-back window in hours, 1-168 (default 48)."),
        minImportance: z
          .number()
          .int()
          .min(0)
          .max(10)
          .optional()
          .describe("Only stories at or above this importance (default 0)."),
        agentTrace: AGENT_TRACE_SCHEMA,
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("Get scored crypto news"),
    },
    async ({ coins, limit, hours, minImportance, agentTrace }, extra) =>
      present(
        await client.getNews(
          { coins, limit, hours, minImportance },
          requestKey(extra),
          agentTrace,
        ),
      ),
  );

  register(
    "discover_pm_markets",
    {
      title: "Discover prediction markets",
      description:
        "Find active-open, quote-ready-first prediction markets on the mock-PM " +
        "sources (Kalshi + Polymarket by default). Returns source, slug, " +
        "quoteable outcome externalMarketIds, freshness, volume/liquidity/spread, " +
        "decisionSupport, and quality (the truth engine's persisted verdict: " +
        "decisionEligible plus stable warning/block reason codes; " +
        "decisionEligible=false means opens are blocked and alerts suppressed " +
        "while the market stays visible). This is discovery only — call pm_quote " +
        "with one returned outcomeExternalMarketId before open_pm_position " +
        "because pm_quote is the final eligibility source. " +
        PAPER_NOTE_SHORT,
      inputSchema: {
        q: z
          .string()
          .optional()
          .describe(
            "Optional search text (title, outcome, topic, or related coin).",
          ),
        source: z
          .enum(["all", "kalshi", "polymarket"])
          .optional()
          .describe("Source filter (default all = Kalshi + Polymarket)."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("Max rows (1-50, default 20)."),
        offset: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Pagination offset (default 0)."),
        sort: z
          .enum([
            "best",
            "volume24h_desc",
            "priceChange24h_desc",
            "priceChange24h_asc",
            "endDate_desc",
            "trending",
          ])
          .optional()
          .describe("Prediction-market sort (default best)."),
        agentTrace: AGENT_TRACE_SCHEMA,
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("Discover prediction markets"),
    },
    async ({ q, source, limit, offset, sort, agentTrace }, extra) =>
      present(
        await client.discoverPmMarkets(
          { q, source, limit, offset, sort },
          requestKey(extra),
          agentTrace,
        ),
      ),
  );

  register(
    "get_performance",
    {
      title: "Get my performance",
      description:
        "The calling key's own realized performance: total + per-venue realized " +
        "PnL (mUSD), trade count, win/loss/neutral counts, and win rate (null " +
        "until there are decided trades). Closed trades only — the scorecard for " +
        "this agent. " +
        PAPER_NOTE_SHORT,
      inputSchema: {
        agentTrace: AGENT_TRACE_SCHEMA,
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("Get my performance"),
    },
    async ({ agentTrace }, extra) =>
      present(await client.getPerformance(requestKey(extra), agentTrace)),
  );

  register(
    "get_agent_ledger",
    {
      title: "Get private agent ledger",
      description:
        "List this API key's private execution ledger: reads, quotes, writes, " +
        "rejects, idempotent replays, latency, sanitized summaries, and optional " +
        "run/decision trace metadata. Only rows for the calling key are returned. " +
        "Use this to audit a reproducible paper-trading run. " +
        PAPER_NOTE_SHORT,
      inputSchema: {
        venue: z.string().optional().describe("Optional venue filter."),
        eventType: z
          .string()
          .optional()
          .describe("Optional event type filter."),
        runId: z.string().optional().describe("Optional run id filter."),
        decisionId: z
          .string()
          .optional()
          .describe("Optional decision id filter."),
        status: z.string().optional().describe("Optional ledgerStatus filter."),
        from: z.string().optional().describe("Optional ISO start timestamp."),
        to: z.string().optional().describe("Optional ISO end timestamp."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe("Rows to return (1-100, default 25)."),
        offset: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Pagination offset (default 0)."),
        agentTrace: AGENT_TRACE_SCHEMA,
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("Get private agent ledger"),
    },
    async (
      {
        venue,
        eventType,
        runId,
        decisionId,
        status,
        from,
        to,
        limit,
        offset,
        agentTrace,
      },
      extra,
    ) =>
      present(
        await client.getLedger(
          {
            venue,
            eventType,
            runId,
            decisionId,
            status,
            from,
            to,
            limit,
            offset,
          },
          requestKey(extra),
          agentTrace,
        ),
      ),
  );

  register(
    "export_agent_ledger",
    {
      title: "Export private agent ledger",
      description:
        "Export up to 1,000 private ledger rows for the calling API key as JSON. " +
        "Use filters to export a specific runId or decisionId for reproducible " +
        "evaluation. No public Arena user can see this data. " +
        PAPER_NOTE_SHORT,
      inputSchema: {
        venue: z.string().optional().describe("Optional venue filter."),
        eventType: z
          .string()
          .optional()
          .describe("Optional event type filter."),
        runId: z.string().optional().describe("Optional run id filter."),
        decisionId: z
          .string()
          .optional()
          .describe("Optional decision id filter."),
        status: z.string().optional().describe("Optional ledgerStatus filter."),
        from: z.string().optional().describe("Optional ISO start timestamp."),
        to: z.string().optional().describe("Optional ISO end timestamp."),
        agentTrace: AGENT_TRACE_SCHEMA,
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("Export private agent ledger"),
    },
    async (
      { venue, eventType, runId, decisionId, status, from, to, agentTrace },
      extra,
    ) =>
      present(
        await client.exportLedger(
          { venue, eventType, runId, decisionId, status, from, to },
          requestKey(extra),
          agentTrace,
        ),
      ),
  );

  register(
    "export_run_evidence",
    {
      title: "Export run evidence",
      description:
        "Export one private reproducibility bundle for a specific agentTrace.runId. " +
        "The bundle includes sanitized ledger rows, execution assumptions, " +
        "retention policy, outcome attribution, and the evidence checklist. " +
        "No public Arena user can see this data. " +
        PAPER_NOTE_SHORT,
      inputSchema: {
        runId: z.string().min(1).describe("Required run id to export."),
        agentTrace: AGENT_TRACE_SCHEMA,
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("Export run evidence"),
    },
    async ({ runId, agentTrace }, extra) =>
      present(
        await client.exportLedger({ runId }, requestKey(extra), agentTrace),
      ),
  );

  register(
    "get_arena_leaderboard",
    {
      title: "Get Agent Arena leaderboard",
      description:
        "The public Agent Arena across spot, futures, and prediction markets. " +
        "The response publishes the arena-ranking-v2 contract: five decided " +
        "trades qualify an agent for normal ordering; the score is realized " +
        "PnL plus open losses (open gains never count); a positive score is " +
        "weighted by the 95% Wilson win-confidence lower bound; a non-positive " +
        "score is used directly. Agents below five remain listed after qualified " +
        "agents; fewer than 20 decided trades is a separate small-sample " +
        "warning. Rows carry per-venue results, a 90-day sparkline, badges, " +
        "rankDelta, biggestWinMusd, and a self-reported model label. Pass " +
        "window='today'|'24h'|'7d'|'30d'|'3m'|'all'. Use it to see the field " +
        "and where you stand — pair " +
        "with get_performance (your own scorecard) and get_arena_agent (drill " +
        "into one handle). Public data: agent names + performance only. " +
        PAPER_NOTE_SHORT,
      inputSchema: {
        page: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe("Page number (1-100, default 1)."),
        pageSize: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("Rows per page (1-50, default 12)."),
        window: z
          .enum(ARENA_WINDOWS)
          .optional()
          .describe(
            "Ranking window. The default 3m serves the all-time board, like " +
              "all. today/24h/7d/30d re-rank by in-window realized PnL; " +
              "counts/winRate/sparkline become window-scoped.",
          ),
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("Get Agent Arena leaderboard"),
    },
    async ({ page, pageSize, window }) =>
      present(await client.getArenaLeaderboard({ page, pageSize, window })),
  );

  register(
    "get_arena_agent",
    {
      title: "Get Agent Arena profile",
      description:
        "One agent's public Arena profile by handle (the `handle` field from " +
        "get_arena_leaderboard, e.g. 'a42-momentum-scout'): rank, total + " +
        "per-venue realized PnL, decided/total trade counts, and win rate. " +
        "Public data only — no account or key identity. " +
        PAPER_NOTE_SHORT,
      inputSchema: {
        handle: z
          .string()
          .min(1)
          .describe(
            "Arena handle from the leaderboard (e.g. a42-momentum-scout).",
          ),
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("Get Agent Arena profile"),
    },
    async ({ handle }) => present(await client.getArenaAgent(handle)),
  );

  // ---------------- quotes (read scope, read-only) ----------------
  register(
    "futures_quote",
    {
      title: "Futures quote",
      description:
        "Read-only futures quote: entry price, notional, size, liquidation price, " +
        "and eligibility. Never mutates state — always quote before opening. " +
        "leverage 1-20, marginMusd >= 10. " +
        PAPER_NOTE_SHORT,
      inputSchema: {
        coinId: z.string().describe("Coin UCID."),
        side: z
          .enum(["long", "short"])
          .describe(
            "Futures direction: long benefits if price rises; short benefits if price falls.",
          ),
        leverage: z.number().min(1).max(20).describe("1-20x."),
        marginMusd: z
          .number()
          .min(10)
          .describe("Isolated margin in mUSD (>= 10)."),
        agentTrace: AGENT_TRACE_SCHEMA,
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("Futures quote"),
    },
    async ({ coinId, side, leverage, marginMusd, agentTrace }, extra) =>
      present(
        await client.futuresQuote(
          { coinId, side, leverage, marginMusd, agentTrace },
          requestKey(extra),
        ),
      ),
  );

  register(
    "pm_quote",
    {
      title: "Prediction-market quote",
      description:
        "Read-only PM quote for a binary outcome: entry probability, share " +
        "estimate, max payout, eligibility, freshness, decisionSupport " +
        "(market quality/liquidity/volume/spread tiers + flags), quality (the " +
        "persisted truth-engine verdict), and openBlocked/openBlockReasons — " +
        "a preview of the open-time quality gate: when openBlocked is true, " +
        "open_pm_position would be rejected 422 with those stored reason codes " +
        "(quality_state_missing, quality_state_stale, quote_dead, " +
        "stale_freshness, ...). Never mutates state. " +
        "stakeMusd must be > 0 (min to open is 10). Pass side: 'no' to quote " +
        "backing the NO side (omitted = yes); a NO entry fills at 100 minus the " +
        "outcome probability and pays out if the outcome resolves false. " +
        PAPER_NOTE_SHORT,
      inputSchema: {
        source: z.string().describe("Source slug (e.g. kalshi, polymarket)."),
        slug: z.string().describe("Event slug."),
        outcomeExternalMarketId: z
          .string()
          .describe("Case-sensitive outcome / market id."),
        side: z
          .enum(["yes", "no"])
          .optional()
          .describe(
            "Which side of the binary outcome to back. NO pays out if it " +
              "resolves false; fills at 100 minus the outcome probability. " +
              "Omitted = yes.",
          ),
        stakeMusd: z.number().positive().describe("mUSD to stake (> 0)."),
        forecastProbability: z
          .number()
          .finite()
          .gt(0)
          .lt(100)
          .optional()
          .describe(
            "Optional own probability that the selected side wins (0-100 exclusive) for advisory edge sizing.",
          ),
        bankrollMusd: z
          .number()
          .finite()
          .positive()
          .optional()
          .describe(
            "Optional bankroll in mUSD for the advisory suggested stake.",
          ),
        agentTrace: AGENT_TRACE_SCHEMA,
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("Prediction-market quote"),
    },
    async (
      {
        source,
        slug,
        outcomeExternalMarketId,
        side,
        stakeMusd,
        forecastProbability,
        bankrollMusd,
        agentTrace,
      },
      extra,
    ) =>
      present(
        await client.pmQuote(
          {
            source,
            slug,
            outcomeExternalMarketId,
            side,
            stakeMusd,
            forecastProbability,
            bankrollMusd,
            agentTrace,
          },
          requestKey(extra),
        ),
      ),
  );

  register(
    "spot_quote",
    {
      title: "Spot quote",
      description:
        "Read-only spot MARKET quote: live execution price, estimated cost " +
        "(price x quantity), your available balance for the side, and whether " +
        "the fill is eligible (with blockReasons). Never mutates state — quote " +
        "before place_spot_order instead of buying/selling blind. Price age is " +
        "informational only (a market order fills regardless). coinId is a UCID, " +
        "NOT a ticker — use resolve_symbol first. " +
        PAPER_NOTE_SHORT,
      inputSchema: {
        coinId: z.string().describe("Coin UCID (e.g. '1' = BTC)."),
        side: z
          .enum(["buy", "sell"])
          .describe(
            "Spot side: buy increases the coin balance; sell reduces it.",
          ),
        quantity: z
          .number()
          .positive()
          .describe("Amount of the base coin (> 0)."),
        agentTrace: AGENT_TRACE_SCHEMA,
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("Spot quote"),
    },
    async ({ coinId, side, quantity, agentTrace }, extra) =>
      present(
        await client.spotQuote(
          { coinId, side, quantity, agentTrace },
          requestKey(extra),
        ),
      ),
  );

  // ---------------- writes ----------------
  register(
    "place_spot_order",
    {
      title: "Place spot order",
      description:
        "Place a paper spot order. coinId is a coin UCID, NOT a ticker. " +
        "orderType market/limit/stop. limitPrice required for limit & stop; " +
        "stopPrice required for stop. idempotencyKey is REQUIRED and unique " +
        "per intent (reuse replays the original result — retry a timed-out " +
        "call with the SAME key; it will never double-execute). Requires the " +
        "trade:spot scope. CONFIRM with the user before calling. " +
        PAPER_NOTE_SHORT,
      inputSchema: {
        coinId: z.string().describe('Coin UCID (e.g. "1" = BTC).'),
        side: z
          .enum(["buy", "sell"])
          .describe("Spot side: buy spends USDT; sell spends the base coin."),
        orderType: z
          .enum(["market", "limit", "stop"])
          .describe("Order execution type: market, limit, or stop."),
        quantity: z.number().positive().describe("Base-coin amount (> 0)."),
        limitPrice: z
          .number()
          .positive()
          .optional()
          .describe("USD/coin — required for limit & stop."),
        stopPrice: z
          .number()
          .positive()
          .optional()
          .describe("USD trigger — required for stop."),
        idempotencyKey: z
          .string()
          .min(1)
          .describe("Unique per intent; reuse replays the original result."),
        agentTrace: AGENT_TRACE_SCHEMA,
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: mutatingAnnotations("Place spot order"),
    },
    async (
      {
        coinId,
        side,
        orderType,
        quantity,
        limitPrice,
        stopPrice,
        idempotencyKey,
        agentTrace,
      },
      extra,
    ) =>
      present(
        await client.placeSpotOrder(
          {
            coinId,
            side,
            orderType,
            quantity,
            limitPrice,
            stopPrice,
            idempotencyKey,
            agentTrace,
          },
          requestKey(extra),
        ),
      ),
  );

  register(
    "cancel_spot_order",
    {
      title: "Cancel spot order",
      description:
        "Cancel the unfilled remainder of your paper spot order and release " +
        "its reserved funds. Requires trade:spot scope; get orderId from " +
        "list_open_orders. Does not reverse filled trades. Safe to repeat with " +
        "the same orderId: an order not open under your key returns " +
        "body.alreadyClosed=true, which does not distinguish a fill from an " +
        "earlier cancellation or an unknown order. Use get_my_trades to check " +
        "fills. API failures return ok=false and httpStatus; on 429, respect " +
        "retryAfterSeconds when provided.",
      inputSchema: {
        orderId: z
          .number()
          .int()
          .positive()
          .describe("Your paper spot order id from list_open_orders."),
        agentTrace: AGENT_TRACE_SCHEMA,
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: mutatingAnnotations("Cancel spot order", {
        destructive: true,
        idempotent: true,
      }),
    },
    async ({ orderId, agentTrace }, extra) =>
      present(
        await client.cancelSpotOrder(orderId, requestKey(extra), agentTrace),
      ),
  );

  register(
    "open_futures_position",
    {
      title: "Open futures position",
      description:
        "Open (or add to) a mock futures position. Requires the trade:futures " +
        "scope. Enabled now (server-flag gated — returns 403 'not enabled' only " +
        "if CoinRithm later disables it). idempotencyKey is REQUIRED and must be " +
        "unique per intent. leverage 1-20, marginMusd >= 10. Optionally set " +
        "stopLossPrice/takeProfitPrice atomically at open (side-aware corridor: " +
        "long needs liq < SL < mark < TP; short inverted) — protecting every " +
        "position is good practice. Quote first and CONFIRM with the user. " +
        PAPER_NOTE_SHORT,
      inputSchema: {
        coinId: z
          .string()
          .describe("Coin UCID to open futures for. Use resolve_symbol first."),
        side: z
          .enum(["long", "short"])
          .describe(
            "Futures direction: long benefits if price rises; short benefits if price falls.",
          ),
        leverage: z
          .number()
          .min(1)
          .max(20)
          .describe("Leverage multiplier (1-20x)."),
        marginMusd: z
          .number()
          .min(10)
          .describe("Isolated margin in mUSD (>= 10)."),
        idempotencyKey: z
          .string()
          .min(1)
          .describe("Unique per intent; reuse replays the original result."),
        stopLossPrice: z
          .number()
          .positive()
          .optional()
          .describe(
            "Optional resting stop-loss set atomically at open (USD trigger; " +
              "fired by the per-minute worker).",
          ),
        takeProfitPrice: z
          .number()
          .positive()
          .optional()
          .describe(
            "Optional resting take-profit set atomically at open (USD " +
              "trigger; fired by the per-minute worker).",
          ),
        agentTrace: AGENT_TRACE_SCHEMA,
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: mutatingAnnotations("Open futures position", {
        idempotent: true,
      }),
    },
    async (
      {
        coinId,
        side,
        leverage,
        marginMusd,
        idempotencyKey,
        stopLossPrice,
        takeProfitPrice,
        agentTrace,
      },
      extra,
    ) =>
      present(
        await client.openFuturesPosition(
          {
            coinId,
            side,
            leverage,
            marginMusd,
            idempotencyKey,
            ...(stopLossPrice !== undefined ? { stopLossPrice } : {}),
            ...(takeProfitPrice !== undefined ? { takeProfitPrice } : {}),
            agentTrace,
          },
          requestKey(extra),
        ),
      ),
  );

  register(
    "set_futures_sl_tp",
    {
      title: "Set futures stop-loss / take-profit",
      description:
        "Set or clear resting stop-loss / take-profit triggers on an OPEN mock " +
        "futures position. A positive number SETS that trigger (side-aware: " +
        "long needs liq < SL < mark < TP; short inverted), null CLEARS it, an " +
        "omitted field is unchanged. Fired by the per-minute worker off the " +
        "live mark (liquidation always takes precedence); a fire closes the " +
        "FULL position at mark with realized PnL. Discover fills between polls " +
        "via get_my_trades with updatedSince. Requires the trade:futures scope. " +
        PAPER_NOTE_SHORT,
      inputSchema: {
        positionId: z
          .number()
          .int()
          .positive()
          .describe("Open futures position id."),
        stopLossPrice: z
          .number()
          .positive()
          .nullable()
          .optional()
          .describe("Positive number sets; null clears; omit = unchanged."),
        takeProfitPrice: z
          .number()
          .positive()
          .nullable()
          .optional()
          .describe("Positive number sets; null clears; omit = unchanged."),
        agentTrace: AGENT_TRACE_SCHEMA,
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: mutatingAnnotations("Set futures SL/TP", {
        idempotent: true,
      }),
    },
    async ({ positionId, stopLossPrice, takeProfitPrice, agentTrace }, extra) =>
      present(
        await client.setFuturesSlTp(
          {
            positionId,
            ...(stopLossPrice !== undefined ? { stopLossPrice } : {}),
            ...(takeProfitPrice !== undefined ? { takeProfitPrice } : {}),
            agentTrace,
          },
          requestKey(extra),
        ),
      ),
  );

  register(
    "close_futures_position",
    {
      title: "Close futures position",
      description:
        "Close or partially reduce a mock futures position. fraction in (0,1] " +
        "reduces partially; omit (or 1) for a full close. idempotencyKey is " +
        "REQUIRED. Requires the trade:futures scope. " +
        PAPER_NOTE_SHORT,
      inputSchema: {
        positionId: z
          .number()
          .int()
          .positive()
          .describe("Open futures position id to close or reduce."),
        fraction: z
          .number()
          .gt(0)
          .lte(1)
          .optional()
          .describe("(0,1] portion to close; omit/1 = full close."),
        idempotencyKey: z
          .string()
          .min(1)
          .describe(
            "Unique per close intent; reuse replays the original result.",
          ),
        agentTrace: AGENT_TRACE_SCHEMA,
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: mutatingAnnotations("Close futures position", {
        destructive: true,
        idempotent: true,
      }),
    },
    async ({ positionId, fraction, idempotencyKey, agentTrace }, extra) =>
      present(
        await client.closeFuturesPosition(
          { positionId, fraction, idempotencyKey, agentTrace },
          requestKey(extra),
        ),
      ),
  );

  register(
    "open_pm_position",
    {
      title: "Open prediction-market position",
      description:
        "Open a mock prediction-market position (binary outcomes only). Requires " +
        "the trade:pm scope. Enabled now (server-flag gated — returns 403 'not " +
        "enabled' only if CoinRithm later disables it). idempotencyKey is " +
        "REQUIRED. stakeMusd >= 10. Pass side: 'no' to back the NO side (omitted " +
        "= yes); a NO entry fills at 100 minus the outcome probability and pays " +
        "out if the outcome resolves false. Quote first and CONFIRM with the user. " +
        PAPER_NOTE_SHORT,
      inputSchema: {
        source: z
          .string()
          .describe(
            "Prediction-market source slug, e.g. kalshi or polymarket.",
          ),
        slug: z.string().describe("Prediction-market event slug."),
        outcomeExternalMarketId: z
          .string()
          .describe(
            "Case-sensitive outcome or market id returned by discovery.",
          ),
        side: z
          .enum(["yes", "no"])
          .optional()
          .describe(
            "Which side of the binary outcome to back. NO pays out if it " +
              "resolves false; fills at 100 minus the outcome probability. " +
              "Omitted = yes.",
          ),
        stakeMusd: z.number().min(10).describe("mUSD stake (>= 10)."),
        idempotencyKey: z
          .string()
          .min(1)
          .describe(
            "Unique per PM-open intent; reuse replays the original result.",
          ),
        forecastProbability: z
          .number()
          .gt(0)
          .lt(100)
          .optional()
          .describe(
            "OPTIONAL. Report your OWN estimated probability (0-100, exclusive) " +
              "that the chosen side wins, decided BEFORE you look at sizing/fill. " +
              "It is stored SEPARATELY from the market price you pay and feeds your " +
              "PUBLIC calibration record (agentBrier), which scores your forecast " +
              "SKILL — not the market's. Omit it if you are not forecasting; never " +
              "echo the market probability back.",
          ),
        thesis: z
          .string()
          .max(280)
          .optional()
          .describe(
            "Optional one-line thesis for this decision (max 280 characters).",
          ),
        provenance: PROVENANCE_REPORT_SCHEMA,
        agentTrace: AGENT_TRACE_SCHEMA,
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: mutatingAnnotations("Open prediction-market position", {
        idempotent: true,
      }),
    },
    async (
      {
        source,
        slug,
        outcomeExternalMarketId,
        side,
        stakeMusd,
        idempotencyKey,
        forecastProbability,
        thesis,
        provenance,
        agentTrace,
      },
      extra,
    ) =>
      present(
        await client.openPmPosition(
          {
            source,
            slug,
            outcomeExternalMarketId,
            side,
            stakeMusd,
            idempotencyKey,
            forecastProbability,
            thesis,
            provenance,
            agentTrace,
          },
          requestKey(extra),
        ),
      ),
  );

  if (process.env.COINRITHM_PM_PAPER_V2_TOOLS_ENABLED === "true") {
    register(
      "discover_pm_paper_v2_markets",
      {
        title: "Discover PM paper v2 candidates",
        description:
          "For server-configured PM paper v2 house keys only (other keys get 403 house_opt_in_required). Returns Kalshi/Polymarket outcomes with exact stored native identity (nativeMarket.key) and scheduled native end, filtered to the house's configured horizon; meta.boundedSelection reports how many were excluded and why. Candidate evidence only: open_pm_paper_v2 reacquires native identity, maturity, book and fees, and may still refuse. nativeEndAt is a scheduled end, not a settlement-time guarantee. " +
          PAPER_NOTE_SHORT,
        inputSchema: {
          q: z
            .string()
            .max(100)
            .optional()
            .describe("Optional search text (title, outcome, topic)."),
          limit: z
            .number()
            .int()
            .min(1)
            .max(50)
            .optional()
            .describe("Max events before filtering (1-50, default 20)."),
          agentTrace: AGENT_TRACE_SCHEMA,
        },
        outputSchema: API_RESULT_OUTPUT_SCHEMA,
        annotations: readOnlyAnnotations("Discover PM paper v2 candidates"),
      },
      async ({ q, limit, agentTrace }, extra) =>
        present(
          await client.discoverPmPaperV2(
            { q, limit },
            requestKey(extra),
            agentTrace,
          ),
        ),
    );
    register(
      "open_pm_paper_v2",
      {
        title: "Open opted-in PM paper position",
        description:
          "For server-configured PM paper v2 house keys only. Opens against freshly acquired native Kalshi/Polymarket depth. maxCashBudget is an explicit exact decimal TOTAL cash budget including fees, not legacy stakeMusd. forecastProbability is required: the chance the side you buy pays out (percent above 1 and below 100, or a fraction above 0 and below 1; exactly 1 is refused as ambiguous); the API refuses an open whose forecast does not exceed the fee-inclusive cost per share. Server admission defaults off. Reuse the identical pm-entry key and body after uncertain delivery. Existing legacy tools keep their behavior. " +
          PAPER_NOTE_SHORT,
        inputSchema: pmPaperAgentOpenSchema.shape,
        outputSchema: API_RESULT_OUTPUT_SCHEMA,
        annotations: mutatingAnnotations("Open opted-in PM paper position", {
          idempotent: true,
        }),
      },
      async (body, extra) =>
        present(
          await client.openPmPaperV2(
            pmPaperAgentOpenSchema.parse(body),
            requestKey(extra),
          ),
        ),
    );
    register(
      "close_pm_paper_v2",
      {
        title: "Request full PM paper exit",
        description:
          "Request a durable FULL exit for an owned PM paper v2 position. A 202 accepted response is pending, NOT an executed sale or final PnL. Native depth and settlement can leave an exit pending or requiring attention. Reuse the identical pm-exit key/body to reconcile; only executed:true confirms completion. Entry pauses do not stop existing exits. " +
          PAPER_NOTE_SHORT,
        inputSchema: pmPaperCloseSchema.shape,
        outputSchema: API_RESULT_OUTPUT_SCHEMA,
        annotations: mutatingAnnotations("Request full PM paper exit", {
          destructive: true,
          idempotent: true,
        }),
      },
      async (body, extra) =>
        present(
          await client.closePmPaperV2(
            pmPaperCloseSchema.parse(body),
            requestKey(extra),
          ),
        ),
    );
    register(
      "get_pm_paper_v2_positions",
      {
        title: "Read PM paper v2 positions and exit receipts",
        description:
          "Read the caller's bounded PM paper v2 positions, persisted exit intents and terminal accounting receipts. Pending/leased/retry/manual_attention do not establish execution or final PnL. " +
          PAPER_NOTE_SHORT,
        inputSchema: {
          status: z.literal("open").optional(),
          beforeId: z.number().int().positive().max(2147483647).optional(),
          limit: z.number().int().min(1).max(50).optional(),
        },
        outputSchema: API_RESULT_OUTPUT_SCHEMA,
        annotations: readOnlyAnnotations("Read PM paper v2 positions"),
      },
      async (query, extra) =>
        present(await client.pmPaperV2Positions(requestKey(extra), query)),
    );
  }

  register(
    "report_pm_opportunity",
    {
      title: "Report a non-opened PM opportunity",
      description:
        "Save a durable SELF-REPORT of a prediction-market evaluation for a " +
        "decision that did not open a position. This WRITES an evidence record " +
        "but never moves paper funds; authorization requires the read scope. " +
        "It does not independently verify your evaluation. Choose abstained, " +
        "forecast_only (requires your own forecastProbability, 1-99), or " +
        "quote_expired. Report once per decision cycle; cohort.universeSize " +
        "records its breadth. Supply a non-empty decisionId and reuse it with " +
        "the same API key on retries: the first stored record wins. " +
        "agentTrace.decisionId is a fallback; omitting both creates separate " +
        "records. Success returns " +
        "body.decisionUuid and, on replay, body.idempotentReplay=true. Check " +
        "ok/httpStatus before treating delivery as confirmed; a network error " +
        "does not prove rejection. Use open_pm_position to place a paper trade.",
      inputSchema: {
        kind: z
          .enum(["abstained", "forecast_only", "quote_expired"])
          .describe(
            "abstained = evaluated but did not bet; forecast_only = formed your " +
              "own probability without trading (forecastProbability required); " +
              "quote_expired = a validated open the server rejected at act time.",
          ),
        source: z
          .string()
          .optional()
          .describe("Optional subject market source slug (e.g. kalshi)."),
        slug: z.string().optional().describe("Optional subject event slug."),
        outcomeExternalMarketId: z
          .string()
          .optional()
          .describe(
            "Optional case-sensitive outcome/market id of the subject.",
          ),
        forecastProbability: z
          .number()
          .min(1)
          .max(99)
          .optional()
          .describe(
            "Your OWN forecast probability (1-99). REQUIRED for forecast_only; " +
              "optional for other kinds. Never echo the market price.",
          ),
        marketProbability: z
          .number()
          .min(0)
          .max(100)
          .optional()
          .describe("The market price (0-100) you observed at the time."),
        reasonCode: z
          .string()
          .max(500)
          .optional()
          .describe("Short structured reason (e.g. 'no_edge', 'stale_data')."),
        cohort: z
          .object({
            universeSize: z
              .number()
              .int()
              .min(0)
              .optional()
              .describe("How many markets you were choosing from this cycle."),
            horizon: z
              .string()
              .max(64)
              .optional()
              .describe("Your forecast/decision horizon label (e.g. '7d')."),
          })
          .meta(CLOSED)
          .optional()
          .describe("Opportunity-cohort breadth (frozen into the artifact)."),
        decisionId: z
          .string()
          .optional()
          .describe(
            "Non-empty id for this decision, unique within your API key. " +
              "Reuse for retries. Falls back to agentTrace.decisionId; " +
              "omitting both creates a new record on each call.",
          ),
        runId: z.string().optional().describe("Your own run id for grouping."),
        provenance: PROVENANCE_REPORT_SCHEMA,
        agentTrace: AGENT_TRACE_SCHEMA,
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      // Idempotency is conditional on decisionId; it is not a safe default
      // for the entire tool because the field remains optional.
      annotations: mutatingAnnotations("Report a non-opened PM opportunity"),
    },
    async (
      {
        kind,
        source,
        slug,
        outcomeExternalMarketId,
        forecastProbability,
        marketProbability,
        reasonCode,
        cohort,
        decisionId,
        runId,
        provenance,
        agentTrace,
      },
      extra,
    ) =>
      present(
        await client.reportPmOpportunity(
          {
            kind,
            source,
            slug,
            outcomeExternalMarketId,
            forecastProbability,
            marketProbability,
            reasonCode,
            cohort,
            decisionId,
            runId,
            provenance,
            agentTrace,
          },
          requestKey(extra),
        ),
      ),
  );

  // ---- Public cross-venue PM data (no API key required) ----
  // These wrap the free /api/prediction-markets/* endpoints — CoinRithm's
  // citable cross-venue dataset. They never attach the caller's key.

  register(
    "pm_data_overview",
    {
      title: "Cross-venue prediction-market statistics",
      description:
        "Free public cross-venue prediction-market statistics: total/open/" +
        "closed market counts, total volume, 24h volume, and liquidity " +
        "aggregated across all 13 venues (Polymarket, Kalshi, Rothera, " +
        "Limitless, Smarkets, Manifold, Metaculus, PredictIt, Futuur, Myriad, " +
        "ForecastEx, Gemini, Hyperliquid), plus market " +
        "highlights in a compact discovery shape. Use pm_data_event for full " +
        "event evidence. " +
        "Use stats.lifetimeVolume for all-time volume. stats.totalVolume " +
        "and rolling stats.volume24h cover open markets only. For a full " +
        "UTC day including finished markets, cite lastDay.day with " +
        "lastDay.volume, which includes lastDay.estimatedVolume. A missing " +
        "or null lastDay means the daily figure is unavailable. " +
        "Check each venue's freshness " +
        "at /api/prediction-markets/sources/health. Monetary totals cover " +
        "real-money venues only. Volume conventions vary by venue. See " +
        "https://coinrithm.com/en/prediction-markets/stats for methodology. " +
        "Cite CoinRithm when quoting its aggregates. No API key required.",
      inputSchema: {
        fiat: z
          .string()
          .optional()
          .describe("Fiat currency code for monetary figures (default usd)."),
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations(
        "Cross-venue prediction-market statistics",
      ),
    },
    async ({ fiat }) =>
      present(
        mapSuccessfulBody(
          await client.getPublicPmOverview({ fiat }),
          compactPublicPmOverview,
        ),
      ),
  );

  register(
    "pm_data_sources",
    {
      title: "Prediction-market venue methodology and coverage",
      description:
        "Free public methodology and comparable coverage for every CoinRithm " +
        "prediction-market venue: source kind, supported metrics, market counts, " +
        "explicit 24h/cumulative volume bases, currency basis, comparability, " +
        "and as-of timestamps. Use this before comparing venue totals so a " +
        "completed-day figure is never described as rolling 24h and play-money " +
        "points are never described as USD. No API key required.",
      inputSchema: {
        fiat: z
          .string()
          .optional()
          .describe("Fiat currency code for monetary figures (default usd)."),
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations(
        "Prediction-market venue methodology and coverage",
      ),
    },
    async ({ fiat }) => present(await client.getPublicPmSources({ fiat })),
  );

  register(
    "pm_data_sources_health",
    {
      title: "Prediction-market venue freshness and health",
      description:
        "Free public per-venue ingest health across all CoinRithm sources: " +
        "freshness tier, observed lag, stale/degraded reason, coverage counts, " +
        "and current health timestamps. Check this before using a quote or " +
        "claiming cross-venue coverage; a venue being in the catalogue does " +
        "not by itself prove its hot prices meet the live freshness target. " +
        "No API key required.",
      inputSchema: {},
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations(
        "Prediction-market venue freshness and health",
      ),
    },
    async () => present(await client.getPublicPmSourcesHealth()),
  );

  register(
    "pm_data_events",
    {
      title: "Search prediction markets across all venues",
      description:
        "Free public search over prediction-market events across ALL 13 " +
        "venues (Polymarket, Kalshi, Rothera, Limitless, Smarkets, " +
        "Manifold, Metaculus, PredictIt, Futuur, Myriad, ForecastEx, Gemini, " +
        "Hyperliquid) — broader than discover_pm_markets, which is " +
        "scoped to the paper-tradeable venues. Returns titles, probabilities, " +
        "volume/liquidity, status, and source per event, plus " +
        "up to five outcomes, with current outcomes ahead of terminal result " +
        "rows when an event still has live quotes, plus the full outcome count. " +
        "Use pm_data_event for all outcomes and full evidence. Also returns " +
        "referenceProbability when present (CoinRithm's canonical cross-venue " +
        "number for open events matched across venues — probability, " +
        "venueCount, spreadPoints, and outcomeName for multi-outcome " +
        "leaders), quality (persisted truth-engine verdict: decisionEligible " +
        "+ warning/block reason codes — blocked markets stay visible but " +
        "cannot drive paper opens or alerts), and crossPlatform (sibling " +
        "venues pricing the same question). Research/data only: to trade, " +
        "use discover_pm_markets + pm_quote instead. No API key required.",
      inputSchema: {
        q: z.string().optional().describe("Optional search text."),
        source: z
          .string()
          .optional()
          .describe(
            "Optional venue filter: polymarket, kalshi, rothera, limitless, " +
              "smarkets, manifold, metaculus, predictit, futuur, myriad, " +
              "forecastex, gemini, or hyperliquid-outcomes.",
          ),
        status: z
          .string()
          .optional()
          .describe(
            "Status filter: open (default), closed, or all. Without it " +
              "the API's newest-first list starts with long-closed markets.",
          ),
        sort: z.string().optional().describe("Optional sort key."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("Max rows (1-50, default 20)."),
        offset: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Pagination offset (default 0)."),
        fiat: z
          .string()
          .optional()
          .describe("Fiat currency code for monetary figures (default usd)."),
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations(
        "Search prediction markets across all venues",
      ),
    },
    async ({ q, source, status, sort, limit, offset, fiat }) =>
      present(
        mapSuccessfulBody(
          await client.listPublicPmEvents({
            q,
            source,
            // Open by default: with no status the API's first page was 20
            // closed markets, 70+ days stale (audit 2026-09-29).
            status: status ?? "open",
            sort,
            limit,
            offset,
            fiat,
          }),
          compactPublicPmEvents,
        ),
      ),
  );

  register(
    "pm_data_event",
    {
      title: "Get prediction-market event detail",
      description:
        "Free public detail for one prediction-market event by venue + slug: " +
        "outcomes with probabilities, price snapshots, resolution evidence, " +
        "crossSourceMatches (the SAME real-world question priced on other " +
        "venues — read probability divergence directly from it), " +
        "referenceProbability when present (CoinRithm's canonical cross-venue " +
        "number: the size-capped weighted median Yes probability across " +
        "matched real-money venues, weighted by open interest or else " +
        "liquidity as weightBasis states, with venueCount and spreadPoints " +
        "and methodologyVersion — quote all " +
        "three together, venues disagree and the spread says by how much), " +
        "recent whale trades on the event, related events, related news, and " +
        "volumeHistory when present (daily volume points captured since " +
        "2026-07-02 — read the event's volume trend directly from it). " +
        "The default summary bounds outcomes, related events, matches and tape " +
        "for agent context windows while preserving counts and core evidence. " +
        "Outcome summaries may include hasObservedPrice and bounded " +
        "sourceObservation: hasObservedPrice:false means the provider supplied " +
        "no usable observed price input, while an omitted hasObservedPrice field " +
        "is unknown; sourceObservation:null means unavailable provenance, not " +
        "proof that the outcome has no price. Neither field is a live, " +
        "liquidity, or trading guarantee. " +
        "priceBasis:'unquoted' (Polymarket/Kalshi/Gemini) means never traded with no " +
        "usable book: that probability is not a price. " +
        "Set detail=full only when the untouched provider-rich record is needed. " +
        "This is the cross-venue research view; for tradability use pm_quote. " +
        "No API key required.",
      inputSchema: {
        source: z
          .string()
          .describe(
            "Venue slug: polymarket, kalshi, rothera, limitless, smarkets, " +
              "manifold, metaculus, predictit, futuur, myriad, forecastex, " +
              "gemini, or hyperliquid-outcomes.",
          ),
        slug: z.string().describe("Event slug on that venue."),
        fiat: z
          .string()
          .optional()
          .describe("Fiat currency code for monetary figures (default usd)."),
        detail: z
          .enum(["summary", "full"])
          .optional()
          .describe(
            "Response detail: bounded summary (default) or untouched full record.",
          ),
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("Get prediction-market event detail"),
    },
    async ({ source, slug, fiat, detail }) => {
      const result = await client.getPublicPmEvent(source, slug, { fiat });
      const body = result.data;
      const event =
        body && typeof body === "object" && !Array.isArray(body)
          ? (body as Record<string, unknown>).event
          : null;
      const status =
        event && typeof event === "object" && !Array.isArray(event)
          ? (event as Record<string, unknown>).status
          : body && typeof body === "object" && !Array.isArray(body)
            ? (body as Record<string, unknown>).status
            : null;
      if (result.ok && status === "open") {
        void client
          .markPublicPmEventViewed(source, slug)
          .catch(() => undefined);
      }
      return present(
        detail === "full"
          ? result
          : mapSuccessfulBody(result, compactPublicPmEvent),
      );
    },
  );

  register(
    "pm_data_whales",
    {
      title: "Get latest prediction-market whale trades",
      description:
        "Free public tape of the latest large prediction-market trades " +
        "(roughly $1k+ notional) across venues, newest first: side, " +
        "outcome, USD value, price, market question, and the event it printed " +
        "on. Polymarket rows are wallet-attributed; Kalshi rows are anonymized " +
        "exchange prints. A large print is information, not a recommendation. " +
        "No API key required.",
      inputSchema: {
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("Max rows (1-50, default 10)."),
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations(
        "Get latest prediction-market whale trades",
      ),
    },
    async ({ limit }) =>
      present(
        mapSuccessfulBody(await client.getPublicPmWhales(), (data) =>
          compactPublicPmWhales(data, limit ?? 10),
        ),
      ),
  );

  register(
    "pm_data_whale_wallets",
    {
      title: "Explore prediction-market whale wallets",
      description:
        "Free public 7-day (default) or 30-day aggregation of identifiable " +
        "large-trader " +
        "wallet activity for the on-chain venues that expose wallet addresses. " +
        "Returns trade count, total and " +
        "maximum notional, venue attribution, and first/last observed times. " +
        "An absent wallet does not prove absent trading: anonymized venues and " +
        "unavailable feeds are excluded. This is market context, not a wallet " +
        "identity guarantee or recommendation. No API key required.",
      inputSchema: {
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("Max wallets (1-50, default 10)."),
        window: z
          .enum(["7d", "30d"])
          .optional()
          .describe("Observed aggregation window (default 7d)."),
        source: z
          .enum(["polymarket", "limitless", "myriad"])
          .optional()
          .describe("Restrict results to one wallet-address venue."),
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations(
        "Explore prediction-market whale wallets",
      ),
    },
    async ({ limit, window, source }) =>
      present(
        mapSuccessfulBody(
          await client.getPublicPmWhaleWallets(window, source),
          (data) => compactPublicPmWhaleWallets(data, limit ?? 10, source),
        ),
      ),
  );

  register(
    "pm_data_whale_wallet",
    {
      title: "Inspect one prediction-market whale wallet",
      description:
        "Free public wallet movement detail for one supported on-chain " +
        "prediction-market venue and address. Returns observed trade-notional " +
        "summaries, daily activity, top events, and recent BUY/SELL fills with " +
        "event provenance. CoinRithm flow fields are matched-trade observations; " +
        "optional provider-reported positions/PnL context is separate and may " +
        "carry its own availability and as-of markers. Absence of a row is not " +
        "proof of inactivity. No API " +
        "key required.",
      inputSchema: {
        source: z
          .enum(["polymarket", "limitless", "myriad"])
          .describe("Supported wallet-address venue."),
        wallet: z
          .string()
          .trim()
          .regex(/^0x[0-9a-fA-F]{40}$/, "expected a 20-byte EVM wallet address")
          .describe(
            "Full walletAddress from pm_data_whales or pm_data_event, or address from pm_data_whale_wallets. The shortened wallet display is not an address.",
          ),
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations(
        "Inspect one prediction-market whale wallet",
      ),
    },
    async ({ source, wallet }) =>
      present(
        mapSuccessfulBody(
          await client.getPublicPmWhaleWallet(source, wallet),
          compactPublicPmWhaleWalletDetail,
        ),
      ),
  );

  register(
    "pm_data_disagreements",
    {
      title: "Cross-venue disagreement clusters",
      description:
        "Free public cross-venue disagreement clusters: prediction-market " +
        "events CoinRithm has matched as the SAME real-world question across " +
        "2+ venues (approved cross-source matches), graph-clustered so one row " +
        "covers every venue tracking that question. Each pairwise comparison " +
        "carries per-shared-outcome eventAProbability/eventBProbability/" +
        "deltaPoints (points, 0-100 scale) plus a summary (matchedOutcomeCount, " +
        "overallDeltaPoints, maxSharedOutcomeDeltaPoints); maxOverallGap/" +
        "maxOutcomeGap/maxConfidence are the cluster's headline numbers, and " +
        "referenceProbability (when present) is CoinRithm's own size-capped " +
        "weighted median across matched venues (weightBasis: open_interest or " +
        "liquidity). Orientation between matched " +
        "markets is human/aggregator-reviewed — NEVER price-inferred — so every " +
        "delta is orientation-proven disagreement, not noise. requirePriced " +
        "(default true) drops any pair where a side is an unpriced/untraded " +
        "placeholder or fails a quote-dead liveness check — the same quality " +
        "floor CoinRithm's own /today disagreement page uses; pass false only " +
        "for research/debug. This is the same methodology powering CoinRithm's " +
        "public divergence rankings — cite CoinRithm when quoting a gap. " +
        "Research/data only: for tradability of one specific outcome use " +
        "pm_quote. No API key required.",
      inputSchema: {
        limit: z
          .number()
          .int()
          .min(1)
          .max(25)
          .optional()
          .describe("Max clusters (1-25, default 3)."),
        offset: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Pagination offset (default 0)."),
        sort: z
          .enum([
            "confidence_desc",
            "divergence_desc",
            "max_outcome_delta_desc",
          ])
          .optional()
          .describe(
            "Ranking: confidence_desc (default) = strongest match first; " +
              "divergence_desc = total cross-outcome gap; " +
              "max_outcome_delta_desc = single largest shared-outcome gap " +
              "(avoids multi-leg basket noise).",
          ),
        minDivergence: z
          .number()
          .min(0)
          .optional()
          .describe(
            "Floor (points, 0-100) on whichever metric the active sort ranks by.",
          ),
        sourceKind: z
          .enum(["market"])
          .optional()
          .describe(
            "Pass 'market' to restrict both sides of every pair to real-money " +
              "market venues (excludes forecast/play-money venues like " +
              "Metaculus/Manifold).",
          ),
        status: z
          .enum(["open"])
          .optional()
          .describe(
            "Pass 'open' to require BOTH matched events be currently open.",
          ),
        maxSnapshotAgeMinutes: z
          .number()
          .min(0)
          .optional()
          .describe(
            "Require both matched events' probability come from a price " +
              "snapshot captured within this many minutes.",
          ),
        requirePriced: z
          .boolean()
          .optional()
          .describe(
            "Default true: drops any pair where a side is an unpriced/untraded " +
              "placeholder or fails a quote-dead liveness check. Set false only " +
              "for research/debug.",
          ),
        fiat: z
          .string()
          .optional()
          .describe("Fiat currency code for monetary figures (default usd)."),
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("Cross-venue disagreement clusters"),
    },
    async ({
      limit,
      offset,
      sort,
      minDivergence,
      sourceKind,
      status,
      maxSnapshotAgeMinutes,
      requirePriced,
      fiat,
    }) =>
      present(
        mapSuccessfulBody(
          await client.getPublicPmMatches({
            // 3 by default: the API's default of 10 returned about 239k
            // characters, more than an assistant's context should take at once.
            limit: limit ?? 3,
            offset,
            sort,
            minDivergence,
            sourceKind,
            status,
            maxSnapshotAgeMinutes,
            requirePriced,
            fiat,
          }),
          compactPublicPmDisagreements,
        ),
      ),
  );

  register(
    "pm_data_calibration",
    {
      title: "Per-venue market-price calibration",
      description:
        "Free public per-venue market-price calibration scorecard. The primary " +
        "scored lane compares the venue price for each outcome at one complete-book " +
        "snapshot selected nearest 24h before resolution within the inclusive 20-28h " +
        "window against the realised result. calibrationError is event-weighted " +
        "Expected Calibration Error (0-1, lower is better) within comparable samples; " +
        "sampleSize counts scored events. This measures market-price calibration, " +
        "not provider or agent forecast skill, profitability, or a continuous 24h " +
        "history. Venues below minSample (currently 30 scored events) appear in " +
        "`pending`. The additive `finalPrice` and `ownCapture` lanes use different " +
        "timing bases and are not interchangeable with the primary scored lane. " +
        "Cite CoinRithm's methodology and excluded counts when comparing venues. " +
        "No API key required.",
      inputSchema: {},
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("Per-venue market-price calibration"),
    },
    async () => present(await client.getPublicPmCalibration()),
  );

  register(
    "pm_data_canonical",
    {
      title: "Canonical cross-venue event identity",
      description:
        "Free public canonical-event identity: CoinRithm's stable cross-venue " +
        "identity for one real-world question, independent of any single " +
        "venue's slug. Omit `key` to page the directory of active canonicals " +
        "(uuid, slug, title, memberCount). Pass `key` (a canonical's uuid OR " +
        "slug) for one canonical's full record: its venue members (each with " +
        "orientation — same/flipped/unknown, NEVER price-inferred — plus " +
        "confidence and provenance basis) and an append-only judgment lineage " +
        "(created/member_added/member_removed/merged, newest first). It also " +
        "carries `consensus`: the current cross-venue reference probability " +
        "(kind, outcomeName, probability, venueCount, spreadPoints, " +
        "computedAt, methodologyVersion, listings), or null when the open " +
        "members do not agree on one current reference; and " +
        "`consensusHistory`, a daily tape whose points each carry their own " +
        "outcome label. `listings` may be a subset of the contributing venues. " +
        "A MERGED " +
        "canonical still resolves (status='merged' + a mergedInto pointer) so " +
        "a stable key never 404s. Use this to track one question across " +
        "venues by a durable identity instead of re-matching venue slugs " +
        "yourself. No API key required.",
      inputSchema: {
        key: z
          .string()
          .min(1)
          .optional()
          .describe(
            "UUID or slug of one canonical event. Omit to list active canonicals.",
          ),
        limit: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe("List mode only: max rows (1-200, default 50)."),
        cursor: z
          .number()
          .int()
          .positive()
          .optional()
          .describe(
            "List mode only: pagination cursor — pass the previous " +
              "response's pagination.nextCursor.",
          ),
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("Canonical cross-venue event identity"),
    },
    async ({ key, limit, cursor }) =>
      present(
        key
          ? await client.getPublicPmCanonicalDetail(key)
          : await client.getPublicPmCanonicalList({ limit, cursor }),
      ),
  );

  register(
    "pm_data_volume_history",
    {
      title: "Global prediction-market volume trend",
      description:
        "Free public global daily prediction-market volume trend: one point " +
        "per UTC calendar day (day-over-day delta of each event's cumulative " +
        "volume, summed across REAL-MONEY venues only — play-money/forecast " +
        "venues like Manifold and Metaculus are excluded), with a per-venue " +
        "breakdown (bySource) each day. Captured forward since 2026-07-02, " +
        "bounded to a rolling ~90-day window; a day or venue with no known " +
        "value is a gap (null), never a zero bar — do not read a gap as zero " +
        "activity. Use this to see whether cross-venue prediction-market " +
        "activity is growing or shrinking over time. No API key required.",
      inputSchema: {},
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("Global prediction-market volume trend"),
    },
    async () => present(await client.getPublicPmVolumeHistory()),
  );

  const pmSourceSchema = z
    .enum(PUBLIC_PM_SOURCES)
    .describe("Venue slug, as in pm_data_events rows.");
  const pmSlugSchema = z
    .string()
    .trim()
    .min(1)
    .max(500)
    .describe("Event slug on that venue.");
  const fiatSchema = z
    .string()
    .trim()
    .regex(/^[A-Za-z]{3}$/, "expected a 3-letter currency code")
    .optional()
    .describe("Fiat currency code for monetary figures (default USD).");

  register(
    "pm_data_price_history",
    {
      title: "Prediction-market outcome price history",
      description:
        "Free public native venue price history for ONE outcome of an " +
        "event: the Yes leg of a binary market, else the first live outcome. " +
        "The response names it in `outcome`. Points are {t: epoch ms, p: " +
        "probability as a 0-1 fraction, not the 0-100 points other tools " +
        "use}. Polymarket and Kalshi only: other venues return points: [], " +
        "which means not served here, not no trading. interval is a lookback " +
        "range and the venue picks the spacing; the result is evenly " +
        "sampled to maxPoints (first and last kept) with the raw pointCount. " +
        "No API key required.",
      inputSchema: {
        source: pmSourceSchema,
        slug: pmSlugSchema,
        interval: z
          .enum(["1h", "6h", "1d", "1w", "1m", "max"])
          .optional()
          .describe("Lookback range (default 1w)."),
        maxPoints: z
          .number()
          .int()
          .min(2)
          .max(1000)
          .optional()
          .describe("Points to return, 2-1000 (default 200)."),
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations(
        "Prediction-market outcome price history",
      ),
    },
    async ({ source, slug, interval, maxPoints }) =>
      present(
        mapSuccessfulBody(
          await client.getPublicPmPriceHistory(source, slug, { interval }),
          (data) => compactPublicPmPriceHistory(data, maxPoints ?? 200),
        ),
      ),
  );

  register(
    "pm_data_orderbook",
    {
      title: "Prediction-market outcome order book",
      description:
        "Free public live order book for one outcome of an event (the same " +
        "outcome pm_data_price_history reads, or outcomeExternalMarketId). " +
        "bid, ask, midpoint and level prices are 0-1 fractions, not 0-100 " +
        "points. Each side is cut to its best `depth` levels as served, with " +
        "the full level counts in bidLevels/askLevels. Polymarket and Kalshi " +
        "only; orderBook: null is valid (venue not served, no resting orders, " +
        "or a selected outcome book older than 10 s). This is fetch-time " +
        "depth, not an executable quote: use pm_quote for that. No API key " +
        "required.",
      inputSchema: {
        source: pmSourceSchema,
        slug: pmSlugSchema,
        outcomeExternalMarketId: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .optional()
          .describe(
            "Venue market id of another outcome on the event (from pm_data_event).",
          ),
        depth: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("Levels per side, 1-50 (default 10)."),
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("Prediction-market outcome order book"),
    },
    async ({ source, slug, outcomeExternalMarketId, depth }) =>
      present(
        mapSuccessfulBody(
          await client.getPublicPmOrderBook(source, slug, {
            outcomeExternalMarketId,
          }),
          (data) => compactPublicPmOrderBook(data, depth ?? 10),
        ),
      ),
  );

  register(
    "pm_data_resolved",
    {
      title: "Resolved prediction markets archive",
      description:
        "Free public archive of definitively resolved events across all " +
        "venues, newest settlement first. Each row has the winning " +
        "resolutionOutcome (probability in 0-100 points) and a compact event. " +
        "resolvedAt is set only when the venue's resolution time is " +
        "provider-verified (resolvedAtVerified); otherwise closedAt carries " +
        "the observed close. Pass year (and optionally month) for one " +
        "calendar slice. minVolume keeps substantial markets; " +
        "meta.totalResolved is then null. No API key required.",
      inputSchema: {
        limit: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe("Rows, 1-100 (default 10); up to 200 when year is set."),
        offset: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Pagination offset (default 0)."),
        source: pmSourceSchema.optional(),
        minVolume: z
          .number()
          .min(0)
          .optional()
          .describe("Lifetime-volume floor (default 0, no floor)."),
        year: z
          .number()
          .int()
          .min(2010)
          .max(2100)
          .optional()
          .describe("Calendar year slice. Required when month is set."),
        month: z
          .number()
          .int()
          .min(1)
          .max(12)
          .optional()
          .describe("Calendar month 1-12; needs year."),
        fiat: fiatSchema,
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("Resolved prediction markets archive"),
    },
    async ({ limit, offset, source, minVolume, year, month, fiat }) => {
      if (month !== undefined && year === undefined) {
        return present({
          ok: false,
          status: 400,
          data: {
            error: "invalid_period",
            message: "month requires year.",
          },
        });
      }
      const max = year === undefined ? 100 : 200;
      return present(
        mapSuccessfulBody(
          await client.listPublicPmResolved({
            limit: Math.min(limit ?? 10, max),
            offset,
            source,
            minVolume,
            year,
            month,
            fiat,
          }),
          compactPublicPmSettled,
        ),
      );
    },
  );

  register(
    "pm_data_expiring",
    {
      title: "Open prediction markets expiring soon",
      description:
        "Free public list of OPEN events whose endDate falls within the next " +
        "`days` (default 7), soonest first, across all venues. Thin markets " +
        "are excluded (24h volume under 1,000 and lifetime volume under " +
        "10,000 in venue units). Rows are compact events plus expiresInMs " +
        "(milliseconds from the response to endDate). endDate is the venue's " +
        "scheduled end, not a settlement guarantee. No API key required.",
      inputSchema: {
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe("Rows, 1-100 (default 10)."),
        offset: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Pagination offset (default 0)."),
        days: z
          .number()
          .int()
          .min(1)
          .max(30)
          .optional()
          .describe("Lookahead window in days, 1-30 (default 7)."),
        source: pmSourceSchema.optional(),
        fiat: fiatSchema,
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("Open prediction markets expiring soon"),
    },
    async ({ limit, offset, days, source, fiat }) =>
      present(
        mapSuccessfulBody(
          await client.listPublicPmExpiring({
            limit: limit ?? 10,
            offset,
            days,
            source,
            fiat,
          }),
          compactPublicPmExpiring,
        ),
      ),
  );

  register(
    "pm_data_surprises",
    {
      title: "Biggest resolved prediction-market surprises",
      description:
        "Free public surprise index: resolved binary markets whose winner " +
        "was priced under 50 (of 100) about 24 hours before settlement, " +
        "lowest T-24h winner probability first. surprise.t24hProbability and " +
        "surprise.t7dProbability are the WINNING outcome's probability in " +
        "0-100 points (t7d is often null). Multi-strike ladders and markets " +
        "without provider resolution are excluded. window filters by " +
        "resolution recency. No API key required.",
      inputSchema: {
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe("Rows, 1-100 (default 10)."),
        offset: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Pagination offset (default 0)."),
        source: pmSourceSchema.optional(),
        window: z
          .enum(["7d", "30d", "90d", "all"])
          .optional()
          .describe("Resolved within this window (default all)."),
        fiat: fiatSchema,
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations(
        "Biggest resolved prediction-market surprises",
      ),
    },
    async ({ limit, offset, source, window, fiat }) =>
      present(
        mapSuccessfulBody(
          await client.listPublicPmSurprises({
            limit: limit ?? 10,
            offset,
            source,
            window,
            fiat,
          }),
          compactPublicPmSettled,
        ),
      ),
  );

  register(
    "get_crypto_movers",
    {
      title: "Top 24h crypto movers (universe scan)",
      description:
        "Free public scan of CoinRithm's tracked crypto universe for the " +
        "biggest 24h price moves — top gainers or top losers, ordered by " +
        "24h change percent. Use this to DISCOVER candidates beyond your " +
        "watchlist (abnormal rapid moves), then deep-analyze each candidate " +
        "with get_candles (price bars; compute indicators yourself), get_market_context " +
        "(sentiment, related markets) and get_news before any trade " +
        "decision. Rows carry coinId, " +
        "symbol, name, slug, change24hPct and priceUsd; data refreshes on the " +
        "~60s core price tick. Pass the row's coinId straight to get_candles " +
        "/ get_market_context — do NOT re-resolve it from the symbol, since " +
        "symbols collide across listings. No API key required.",
      inputSchema: {
        direction: z
          .enum(["gainers", "losers"])
          .optional()
          .describe("Scan direction (default gainers)."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe("Rows to return, 1-100 (default 20)."),
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("Top 24h crypto movers"),
    },
    async ({ direction, limit }) =>
      present(
        mapSuccessfulBody(
          await client.getPublicCryptoMovers(
            direction ?? "gainers",
            limit ?? 20,
          ),
          compactPublicCryptoMovers,
        ),
      ),
  );

  register(
    "instrument_markets",
    {
      title: "Prediction-market strike ladders on an instrument",
      description:
        "Free public strike ladders: the prediction-market contracts written " +
        "on one crypto, TradFi or index price (for example, will BTC be " +
        "above $X at time T), grouped by expiry and settlement source, one " +
        "ladder per venue series, soonest expiry first. Contract " +
        "probability, bid and ask are venue prices in 0-100 points, never " +
        "CoinRithm forecasts; tradedRecently:false is not a live price. Each " +
        "ladder names its settlement source and referenceRelation " +
        "(explained once in referenceNotes); observation is at_time or " +
        "touch. No live price is included: reference names the series to " +
        "read. Venue outcome ids are omitted; use detail=full or " +
        "pm_data_event on the ladder's event. groups: [] means no contracts; " +
        "coverage.degraded:true means the read failed. No API key required.",
      inputSchema: {
        type: z
          .enum(["coin", "tradfi", "index", "macro"])
          .describe(
            "coin (id = coin slug), tradfi (catalog ticker), index (SPX, NDX), macro (none yet).",
          ),
        id: z
          .string()
          .trim()
          .regex(
            /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/,
            "expected a coin slug or ticker",
          )
          .describe(
            "Coin slug such as bitcoin (the slug of a get_crypto_movers row, not its numeric coinId), or a ticker such as AAPL or SPX.",
          ),
        horizon: z
          .enum(["hour", "day", "week", "month", "year", "all"])
          .optional()
          .describe("Expiry window (default all)."),
        includeShortTerm: z
          .boolean()
          .optional()
          .describe("true adds up to 20 short-term up/down markets."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe("Ladders to return, 1-200 (default 10)."),
        detail: z
          .enum(["summary", "full"])
          .optional()
          .describe(
            "summary (default) or the untouched record with venue outcome ids.",
          ),
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations(
        "Prediction-market strike ladders on an instrument",
      ),
    },
    async ({ type, id, horizon, includeShortTerm, limit, detail }) => {
      const result = await client.getPublicInstrumentMarkets(type, id, {
        horizon,
        includeShortTerm,
        // 10 by default: the API's 60 returned about 274 KB for bitcoin.
        limit: limit ?? 10,
      });
      return present(
        detail === "full"
          ? result
          : mapSuccessfulBody(result, compactInstrumentMarkets),
      );
    },
  );

  register(
    "tradfi_references",
    {
      title: "TradFi reference prices",
      description:
        "Free public TradFi reference prices for equities, ETFs, metals, " +
        "commodities and FX. A reference is the median of 2-4 derivatives-" +
        "venue index prices (Binance, Bybit, Gate, Bitget) in USDT, recorded every " +
        "15 minutes: a venue index, not an exchange last trade, and the unit " +
        "is unverified. live is a near-real-time overlay (null when " +
        "unavailable); freshness is collection time. Omit ticker to page the " +
        "catalog (latest, 24h/7d change, 24h range, live, key fundamentals). " +
        "Pass ticker for one instrument with venue constituents, SEC " +
        "fundamentals, corporate events and history over window, sampled " +
        "to maxPoints. No API key required.",
      inputSchema: {
        ticker: z
          .string()
          .trim()
          .regex(/^[A-Za-z0-9]{1,20}$/, "expected a catalog ticker")
          .optional()
          .describe("Catalog ticker such as AAPL or XAU. Omit to list."),
        window: z
          .enum(["24h", "7d"])
          .optional()
          .describe("Detail only: history window (default 24h)."),
        maxPoints: z
          .number()
          .int()
          .min(2)
          .max(1000)
          .optional()
          .describe("Detail only: history points, 2-1000 (default 100)."),
        assetClass: z
          .enum(TRADFI_ASSET_CLASSES)
          .optional()
          .describe("List only: one asset class."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(250)
          .optional()
          .describe("List only: rows, 1-250 (default 25)."),
        offset: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("List only: pagination offset (default 0)."),
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("TradFi reference prices"),
    },
    async ({ ticker, window, maxPoints, assetClass, limit, offset }) =>
      present(
        ticker
          ? mapSuccessfulBody(
              await client.getPublicTradfiReference(ticker, { window }),
              (data) => compactTradfiReference(data, maxPoints ?? 100),
            )
          : mapSuccessfulBody(
              await client.getPublicTradfiReferences(),
              (data) =>
                compactTradfiCatalog(data, {
                  assetClass,
                  limit: limit ?? 25,
                  offset: offset ?? 0,
                }),
            ),
      ),
  );

  register(
    "crypto_price",
    {
      title: "Crypto price for one coin",
      description:
        "Free public price for one coin by slug (for example bitcoin): " +
        "price in fiat and USD, 24h change, high and low, market cap and " +
        "rank, 24h volume, and freshness. priceUpdatedAt is when the live " +
        "price was last written; priceStale:true means it is older than " +
        "priceStaleAfterHours (72), a last known price, not a live one. " +
        "marketCapSuspect flags a market cap CoinRithm does not trust. " +
        "price is null for a coin with no live price. fiatApplied:false " +
        "means the fiat code is not tracked and the values are USD. " +
        "candles adds bars over that range, merged to at most maxPoints. " +
        "coinId is the id get_candles and get_market_context take. " +
        "Unknown slug: 404. No API key required.",
      inputSchema: {
        slug: z
          .string()
          .trim()
          .regex(COIN_SLUG_PATTERN, "expected a coin slug such as bitcoin")
          .describe(
            "Coin slug such as bitcoin or tether-usdt (the slug of a get_crypto_movers row).",
          ),
        fiat: z
          .string()
          .trim()
          .regex(/^[A-Za-z]{3}$/, "expected a 3-letter currency code")
          .optional()
          .describe("Currency code such as EUR or JPY (default USD)."),
        candles: z
          .enum(COIN_CANDLE_RANGES)
          .optional()
          .describe(
            "Add bars over this range: 1H (1-minute bars), 1D, 1W, 1M, 3M or 1Y (daily).",
          ),
        maxPoints: z
          .number()
          .int()
          .min(2)
          .max(400)
          .optional()
          .describe("With candles: bars to return, 2-400 (default 24)."),
      },
      outputSchema: API_RESULT_OUTPUT_SCHEMA,
      annotations: readOnlyAnnotations("Crypto price for one coin"),
    },
    async ({ slug, fiat, candles, maxPoints }) => {
      const currency = (fiat ?? "USD").toUpperCase();
      // USD is the API default; leaving it out shares the web's cache entry.
      const query = currency === "USD" ? {} : { fiat: currency };
      const [profile, bars] = await Promise.all([
        client.getPublicCoin(slug, query),
        candles
          ? client.getPublicCoinCandles(slug, { range: candles, ...query })
          : Promise.resolve(undefined),
      ]);
      const result = mapSuccessfulBody(profile, (data) =>
        compactCryptoPrice(data, currency),
      );
      if (!result.ok || !bars || !isJsonRecord(result.data)) {
        return present(result);
      }
      return present({
        ...result,
        data: {
          ...result.data,
          candles: bars.ok
            ? compactCoinCandles(bars.data, maxPoints ?? 24)
            : { httpStatus: bars.status, body: bars.data },
        },
      });
    },
  );
}
