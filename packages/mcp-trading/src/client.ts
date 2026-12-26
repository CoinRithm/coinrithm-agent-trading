import { CALLER_IP_HEADER, callerIp } from "./requestContext.js";
import {
  PM_PAPER_V2_BASE,
  type PmPaperOpen,
  type PmPaperClose,
} from "./pmPaperV2.js";
// Thin HTTP client for the CoinRithm agent surface (/api/agent/*).
//
// Auth: a user-minted API key (crk_live_…) passed as `Authorization: Bearer …`.
//
// Two auth modes:
//   - stdio (single-user, local): the key comes from COINRITHM_API_KEY at
//     startup and is the client's default for every request.
//   - Streamable HTTP (multi-user, hosted at mcp.coinrithm.com): each request
//     carries the *caller's own* key in its Authorization header. The HTTP entry
//     reads that header per request and passes it to every client call as a
//     per-request override, so one shared server serves many users without a
//     global key. COINRITHM_API_KEY is NOT used (and need not be set) in this mode.
//
// Config comes from the environment:
//   - COINRITHM_API_KEY  (stdio only) — the crk_live_… key.
//   - COINRITHM_API_URL  (optional)   — base URL; defaults to production.
//
// IMPORTANT: this module must NEVER write to stdout (stdout is the MCP JSON-RPC
// channel). All diagnostics go to stderr via the logger below.

import { retryAfterSeconds } from "./retryAfter.js";

export const DEFAULT_BASE_URL = "https://api.coinrithm.com";

/** Every ranking window GET /api/arena accepts (openapi.yaml, the same list). */
export const ARENA_WINDOWS = [
  "today",
  "24h",
  "7d",
  "30d",
  "3m",
  "all",
] as const;
export type ArenaWindow = (typeof ARENA_WINDOWS)[number];

export function log(...args: unknown[]): void {
  // stderr only — stdout is reserved for the MCP protocol.
  console.error("[coinrithm-mcp]", ...args);
}

export interface ClientConfig {
  // Default key for the single-user stdio path. Omitted in the multi-user HTTP
  // path, where each request supplies its own key as a per-call override.
  apiKey?: string;
  baseUrl: string;
}

export interface AgentTrace {
  runId?: string;
  decisionId?: string;
  strategyLabel?: string;
  confidence?: number;
  rationaleSummary?: string;
}

function resolveBaseUrl(): string {
  return (process.env.COINRITHM_API_URL?.trim() || DEFAULT_BASE_URL).replace(
    /\/+$/,
    "",
  );
}

// stdio path (single user). The key is OPTIONAL since 2026-10-16 (audit):
// without one the server starts in data-only mode, exactly like the hosted
// server: keyless tools (pm_data_*, instrument_markets, tradfi_references,
// crypto_price, get_arena_*, get_crypto_movers) work and
// every keyed tool returns the structured missing_api_key result. Requiring a
// key blocked the one-line `npx -y @coinrithm/mcp-trading` data install.
export function loadConfig(): ClientConfig {
  const apiKey = process.env.COINRITHM_API_KEY?.trim();
  if (!apiKey) {
    log(
      "no COINRITHM_API_KEY: data-only mode. Keyless data tools work; paper-trading " +
        "tools need a key from CoinRithm → Settings → API Keys.",
    );
    return { baseUrl: resolveBaseUrl() };
  }
  if (!apiKey.startsWith("crk_live_")) {
    log(
      "warning: COINRITHM_API_KEY does not start with 'crk_live_' — it will likely be rejected.",
    );
  }
  return { apiKey, baseUrl: resolveBaseUrl() };
}

// HTTP (multi-user) path: NO startup key. Each request brings its own.
// COINRITHM_API_KEY is intentionally ignored here even if present.
export function loadHttpConfig(): ClientConfig {
  return { baseUrl: resolveBaseUrl() };
}

// Extract a bare crk_live_… token from an incoming `Authorization` header value.
// Accepts "Bearer <key>" (case-insensitive scheme) or a raw key. Header values
// from the SDK's IsomorphicHeaders may be string | string[] | undefined.
export function bearerFromHeader(
  value: string | string[] | undefined,
): string | undefined {
  const raw = (Array.isArray(value) ? value[0] : value)?.trim();
  if (!raw) return undefined;
  const m = /^bearer\s+(.+)$/i.exec(raw);
  const token = (m ? m[1] : raw).trim();
  return token || undefined;
}

export interface ApiResult {
  ok: boolean;
  status: number;
  ledgerEventId?: string | null;
  ledgerStatus?: string | null;
  // Parsed JSON body when available, else raw text.
  data: unknown;
}

type TraceableBody<T extends Record<string, unknown>> = T & {
  agentTrace?: AgentTrace;
};

// SELF-REPORTED provenance a caller MAY attach to a pm/open or pm/opportunity so the
// durable artifact records WHAT RAN. All fields carry NO trust: the server always
// stamps executionPolicyVersion / evaluationPolicyVersion / providerVerified itself
// (providerVerified can never be raised by a caller) and validates/caps/hex-checks
// these. promptHash / configHash MUST be sha256 hex (64 chars) — hashes only, never
// raw prompt or config text. Sending any block (even {}) makes the row schemaVersion 2.
export type ProvenanceReport = {
  runtimeKind?:
    "hosted_scheduler" | "self_host_runner" | "byo_api" | "mcp_tool";
  packageVersion?: string;
  bundleId?: string;
  bundleVersion?: string;
  skillVersions?: Record<string, string>;
  promptHash?: string;
  configHash?: string;
  modelProvider?: string;
  modelName?: string;
  evidenceRef?: { snapshotIds?: string[]; sourceCapturedAt?: string };
};

const applyAgentTraceHeaders = (
  headers: Record<string, string>,
  trace: AgentTrace | undefined,
): void => {
  if (!trace) return;
  if (trace.runId) headers["X-CoinRithm-Run-Id"] = trace.runId;
  if (trace.decisionId) headers["X-CoinRithm-Decision-Id"] = trace.decisionId;
  if (trace.strategyLabel) {
    headers["X-CoinRithm-Strategy-Label"] = trace.strategyLabel;
  }
  if (typeof trace.confidence === "number") {
    headers["X-CoinRithm-Confidence"] = String(trace.confidence);
  }
};

const traceFromBody = (body: unknown): AgentTrace | undefined =>
  body && typeof body === "object" && "agentTrace" in body
    ? (body as { agentTrace?: AgentTrace }).agentTrace
    : undefined;

// Where a user mints an API key (Settings -> API Keys). Named in every
// missing-key error so an assistant can tell its user where to go.
export const API_KEY_MINT_URL =
  "https://www.coinrithm.com/en/settings/api-keys";

// Upstream ceiling for every API call (audit 2026-10-16: none existed, so a
// hung upstream held the tool call open until undici's ~300 s default).
// Measured before choosing it: the slowest successful hosted calls in 24 h
// took 26-29 s (cold heavy reads), so 35 s cuts hangs without failing them.
export const UPSTREAM_TIMEOUT_MS = 35_000;

const upstreamFailure = (err: unknown): ApiResult => {
  const timedOut =
    err instanceof Error &&
    (err.name === "TimeoutError" || err.name === "AbortError");
  return {
    ok: false,
    status: 0,
    data: timedOut
      ? {
          error: "upstream_timeout",
          message: `CoinRithm API did not answer within ${UPSTREAM_TIMEOUT_MS / 1000} s. Retry shortly.`,
        }
      : {
          error: "network_error",
          message: err instanceof Error ? err.message : String(err),
        },
  };
};

export class CoinRithmClient {
  // Default key for the stdio (single-user) path. Undefined in the multi-user
  // HTTP path, where every call must pass a per-request `apiKey` override.
  private readonly defaultApiKey?: string;
  private readonly baseUrl: string;

  constructor(config: ClientConfig) {
    this.defaultApiKey = config.apiKey;
    this.baseUrl = config.baseUrl;
  }

  private async request(
    method: "GET" | "POST",
    path: string,
    opts: {
      query?: Record<string, string | number | undefined>;
      body?: unknown;
      agentTrace?: AgentTrace;
      // Per-request key (multi-user HTTP). Falls back to the constructor key
      // (single-user stdio). One of the two MUST be present.
      apiKey?: string;
    } = {},
  ): Promise<ApiResult> {
    const apiKey = opts.apiKey ?? this.defaultApiKey;
    if (!apiKey) {
      return {
        ok: false,
        status: 401,
        data: {
          error: "missing_api_key",
          message:
            "No API key for this request. Mint a free key at " +
            `${API_KEY_MINT_URL}, then on the hosted MCP send ` +
            "`Authorization: Bearer crk_live_…`, or for the local server " +
            "set COINRITHM_API_KEY. Public data tools (pm_data_*, " +
            "instrument_markets, tradfi_references, crypto_price, " +
            "get_arena_*, get_crypto_movers) need no key.",
        },
      };
    }

    const url = new URL(this.baseUrl + path);
    if (opts.query) {
      for (const [k, v] of Object.entries(opts.query)) {
        if (v !== undefined && v !== null && v !== "") {
          url.searchParams.set(k, String(v));
        }
      }
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${apiKey}`,
      Accept: "application/json",
    };
    applyAgentTraceHeaders(
      headers,
      opts.agentTrace ?? traceFromBody(opts.body),
    );
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    const ip = callerIp();
    if (ip) headers[CALLER_IP_HEADER] = ip;

    let res: Response;
    try {
      res = await fetch(url.toString(), {
        method,
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
    } catch (err) {
      log(`network error calling ${method} ${path}:`, err);
      return upstreamFailure(err);
    }

    const text = await res.text();
    let data: unknown = text;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        // leave as text
      }
    }
    if (res.status === 429) {
      // Surface the back-off contract so an agent can pace itself instead of
      // hammering: 120 req/min per key baseline, 20 trade-writes/min.
      const retryAfter = retryAfterSeconds(res.headers.get("retry-after"));
      data = {
        ...(typeof data === "object" && data !== null
          ? data
          : { error: String(data) }),
        retryAfterSeconds: retryAfter ?? null,
        hint: "Rate limited. Wait retryAfterSeconds (or the Retry-After header) before retrying; pace future calls using the RateLimit-Remaining response header.",
      };
    }
    return {
      ok: res.ok,
      status: res.status,
      ledgerEventId: res.headers.get("x-coinrithm-ledger-event-id"),
      ledgerStatus: res.headers.get("x-coinrithm-ledger-status"),
      data,
    };
  }

  // Public, keyless GET against the free cross-venue data API
  // (/api/prediction-markets/*). No Authorization header is ever attached:
  // these endpoints require no key, and the caller's trading key must not
  // leak into them. No ledger headers exist on this surface either.
  private async publicRequest(
    path: string,
    query?: Record<string, string | number | boolean | undefined>,
  ): Promise<ApiResult> {
    const url = new URL(this.baseUrl + path);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null && v !== "") {
          url.searchParams.set(k, String(v));
        }
      }
    }

    let res: Response;
    try {
      const ip = callerIp();
      res = await fetch(url.toString(), {
        method: "GET",
        headers: {
          Accept: "application/json",
          ...(ip ? { [CALLER_IP_HEADER]: ip } : {}),
        },
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
    } catch (err) {
      log(`network error calling GET ${path}:`, err);
      return upstreamFailure(err);
    }

    const text = await res.text();
    let data: unknown = text;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        // leave as text
      }
    }
    return { ok: res.ok, status: res.status, data };
  }

  // ---- public PM data (no key required) ----
  getPublicPmOverview(query?: { fiat?: string }) {
    return this.publicRequest("/api/prediction-markets/overview", query);
  }
  getPublicPmSources(query?: { fiat?: string }) {
    return this.publicRequest("/api/prediction-markets/sources", query);
  }
  getPublicPmSourcesHealth() {
    return this.publicRequest("/api/prediction-markets/sources/health");
  }
  listPublicPmEvents(query?: {
    q?: string;
    source?: string;
    status?: string;
    sort?: string;
    limit?: number;
    offset?: number;
    fiat?: string;
  }) {
    return this.publicRequest("/api/prediction-markets/events", query);
  }
  getPublicPmEvent(source: string, slug: string, query?: { fiat?: string }) {
    return this.publicRequest(
      `/api/prediction-markets/events/${encodeURIComponent(source)}/${encodeURIComponent(slug)}`,
      query,
    );
  }
  /** Best-effort anonymous interest marker for an explicitly viewed open event. */
  markPublicPmEventViewed(source: string, slug: string): Promise<ApiResult> {
    const path = `/api/prediction-markets/events/${encodeURIComponent(source)}/${encodeURIComponent(slug)}/view`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1000);
    return fetch(this.baseUrl + path, {
      method: "POST",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    })
      .then(async (res) => {
        const text = await res.text();
        let data: unknown = text;
        if (text) {
          try {
            data = JSON.parse(text);
          } catch {
            // leave as text
          }
        }
        return { ok: res.ok, status: res.status, data };
      })
      .catch((err) => ({
        ok: false,
        status: 0,
        data: {
          error:
            err instanceof DOMException && err.name === "AbortError"
              ? "timeout"
              : "network_error",
        },
      }))
      .finally(() => clearTimeout(timer));
  }
  getPublicPmWhales() {
    return this.publicRequest("/api/prediction-markets/whales");
  }
  getPublicPmWhaleWallets(
    window?: "7d" | "30d",
    source?: "polymarket" | "limitless" | "myriad",
  ) {
    return this.publicRequest("/api/prediction-markets/whales/wallets", {
      ...(window ? { window } : {}),
      ...(source ? { source } : {}),
    });
  }
  getPublicPmWhaleWallet(source: string, wallet: string) {
    return this.publicRequest(
      `/api/prediction-markets/whales/wallets/${encodeURIComponent(source)}/${encodeURIComponent(wallet)}`,
    );
  }
  // Cross-venue disagreement clusters (approved event matches, graph-clustered).
  getPublicPmMatches(query?: {
    limit?: number;
    offset?: number;
    sort?: string;
    minDivergence?: number;
    sourceKind?: string;
    status?: string;
    maxSnapshotAgeMinutes?: number;
    requirePriced?: boolean;
    fiat?: string;
  }) {
    return this.publicRequest("/api/prediction-markets/matches/public", query);
  }
  // Per-venue forecast-accuracy calibration (ECE + reliability curve). No query params.
  getPublicPmCalibration() {
    return this.publicRequest("/api/prediction-markets/calibration");
  }
  getPublicPmCanonicalList(query?: { limit?: number; cursor?: number }) {
    return this.publicRequest("/api/prediction-markets/canonical", query);
  }
  getPublicPmCanonicalDetail(key: string) {
    return this.publicRequest(
      `/api/prediction-markets/canonical/${encodeURIComponent(key)}`,
    );
  }
  // Global daily volume trend (real-money venues only). No query params.
  getPublicPmVolumeHistory() {
    return this.publicRequest("/api/prediction-markets/volume-history");
  }
  // Native venue price history for ONE outcome (Polymarket and Kalshi; other
  // venues answer 200 with points: []). Points are {t: epoch ms, p: 0-1}.
  getPublicPmPriceHistory(
    source: string,
    slug: string,
    query?: { interval?: string },
  ) {
    return this.publicRequest(
      `/api/prediction-markets/event/${encodeURIComponent(source)}/${encodeURIComponent(slug)}/price-history`,
      query,
    );
  }
  // Live order book for the same outcome price-history describes, or the
  // outcome named by outcomeExternalMarketId. Prices are 0-1 fractions.
  getPublicPmOrderBook(
    source: string,
    slug: string,
    query?: { outcomeExternalMarketId?: string },
  ) {
    return this.publicRequest(
      `/api/prediction-markets/event/${encodeURIComponent(source)}/${encodeURIComponent(slug)}/orderbook`,
      query,
    );
  }
  listPublicPmResolved(query?: {
    limit?: number;
    offset?: number;
    fiat?: string;
    source?: string;
    minVolume?: number;
    year?: number;
    month?: number;
  }) {
    return this.publicRequest("/api/prediction-markets/resolved", query);
  }
  listPublicPmExpiring(query?: {
    limit?: number;
    offset?: number;
    fiat?: string;
    days?: number;
    source?: string;
  }) {
    return this.publicRequest("/api/prediction-markets/expiring", query);
  }
  listPublicPmSurprises(query?: {
    limit?: number;
    offset?: number;
    fiat?: string;
    source?: string;
    window?: string;
  }) {
    return this.publicRequest("/api/prediction-markets/surprises", query);
  }

  // ---- public instrument and TradFi reference data (no key required) ----
  // Prediction-market strike ladders written on one instrument's price. The
  // API returns 400 for any query parameter other than these three.
  getPublicInstrumentMarkets(
    type: string,
    id: string,
    query?: { horizon?: string; includeShortTerm?: boolean; limit?: number },
  ) {
    return this.publicRequest(
      `/api/instruments/${encodeURIComponent(type)}/${encodeURIComponent(id)}/markets`,
      query,
    );
  }
  // The catalog accepts no query parameters (any one returns 400).
  getPublicTradfiReferences() {
    return this.publicRequest("/api/market/references");
  }
  getPublicTradfiReference(ticker: string, query?: { window?: string }) {
    return this.publicRequest(
      `/api/market/references/${encodeURIComponent(ticker)}`,
      query,
    );
  }

  // ---- public crypto data (no key required) ----
  // Top 24h movers across the tracked coin universe (user feature request,
  // 2026-08-18: agents previously could only analyze manually-added pairs).
  // Backend caps limit at 100; rows are {ucid, symbol, name, slug, change24h,
  // currentPrice} ordered by 24h change.
  getPublicCryptoMovers(direction: "gainers" | "losers", limit?: number) {
    return this.publicRequest(
      direction === "losers"
        ? "/api/coins/top-losers"
        : "/api/coins/top-gainers",
      { limit },
    );
  }
  // One coin's profile by slug: price in USD and `fiat`, 24h change, market
  // cap, volume and the live-price as-of (priceUpdatedAt, priceStale).
  // Numerics are decimal strings. An unknown slug is 404 {message}.
  getPublicCoin(slug: string, query?: { fiat?: string }) {
    return this.publicRequest(`/api/coins/${encodeURIComponent(slug)}`, query);
  }
  // OHLC bars by slug; `range` fixes lookback and resolution (1H = 60 x 1m).
  getPublicCoinCandles(
    slug: string,
    query?: { range?: string; fiat?: string },
  ) {
    return this.publicRequest(
      `/api/coins/${encodeURIComponent(slug)}/candles`,
      query,
    );
  }

  // Every method takes an optional trailing `apiKey` (the per-request key for
  // the multi-user HTTP path). When omitted, the constructor key (stdio) is used.

  // ---- reads (scope: read) ----
  whoami(apiKey?: string, agentTrace?: AgentTrace) {
    return this.request("GET", "/api/agent/me", { apiKey, agentTrace });
  }
  getPortfolio(
    query?: { fiat?: string; locale?: string },
    apiKey?: string,
    agentTrace?: AgentTrace,
  ) {
    return this.request("GET", "/api/agent/portfolio", {
      query,
      apiKey,
      agentTrace,
    });
  }
  getWallet(
    query?: { coinId?: string },
    apiKey?: string,
    agentTrace?: AgentTrace,
  ) {
    return this.request("GET", "/api/agent/wallet", {
      query,
      apiKey,
      agentTrace,
    });
  }
  resolveSymbol(
    query: { q: string },
    apiKey?: string,
    agentTrace?: AgentTrace,
  ) {
    return this.request("GET", "/api/agent/resolve", {
      query,
      apiKey,
      agentTrace,
    });
  }
  getEquityCurve(
    query?: { days?: number; granularity?: "daily" | "realized" },
    apiKey?: string,
    agentTrace?: AgentTrace,
  ) {
    return this.request("GET", "/api/agent/equity-curve", {
      query,
      apiKey,
      agentTrace,
    });
  }
  getMyTrades(
    query?: { venue?: string; limit?: number; updatedSince?: string },
    apiKey?: string,
    agentTrace?: AgentTrace,
  ) {
    return this.request("GET", "/api/agent/trades", {
      query,
      apiKey,
      agentTrace,
    });
  }
  getMarketContext(coinId: string, apiKey?: string, agentTrace?: AgentTrace) {
    return this.request(
      "GET",
      `/api/agent/market/${encodeURIComponent(coinId)}`,
      { apiKey, agentTrace },
    );
  }
  getSpotReference(coinId: string, apiKey?: string, agentTrace?: AgentTrace) {
    return this.request(
      "GET",
      `/api/agent/spot/reference/${encodeURIComponent(coinId)}`,
      { apiKey, agentTrace },
    );
  }
  getCandles(
    coinId: string,
    query?: { range?: "1H" | "1D" | "1W" | "1M" | "3M"; fiat?: string },
    apiKey?: string,
    agentTrace?: AgentTrace,
  ) {
    return this.request(
      "GET",
      `/api/agent/market/${encodeURIComponent(coinId)}/candles`,
      { query, apiKey, agentTrace },
    );
  }
  getNews(
    query: {
      coins: string;
      limit?: number;
      hours?: number;
      minImportance?: number;
    },
    apiKey?: string,
    agentTrace?: AgentTrace,
  ) {
    return this.request("GET", "/api/agent/news", {
      query,
      apiKey,
      agentTrace,
    });
  }
  discoverPmPaperV2(
    query?: { q?: string; limit?: number },
    apiKey?: string,
    agentTrace?: AgentTrace,
  ) {
    return this.request("GET", "/api/agent/pm/v2/discover", {
      query,
      apiKey,
      agentTrace,
    });
  }
  discoverPmMarkets(
    query?: {
      q?: string;
      source?: "all" | "kalshi" | "polymarket";
      limit?: number;
      offset?: number;
      sort?: string;
    },
    apiKey?: string,
    agentTrace?: AgentTrace,
  ) {
    return this.request("GET", "/api/agent/pm/discover", {
      query,
      apiKey,
      agentTrace,
    });
  }
  getPerformance(apiKey?: string, agentTrace?: AgentTrace) {
    return this.request("GET", "/api/agent/performance", {
      apiKey,
      agentTrace,
    });
  }
  getLedger(
    query?: {
      venue?: string;
      eventType?: string;
      runId?: string;
      decisionId?: string;
      status?: string;
      from?: string;
      to?: string;
      limit?: number;
      offset?: number;
    },
    apiKey?: string,
    agentTrace?: AgentTrace,
  ) {
    return this.request("GET", "/api/agent/ledger", {
      query,
      apiKey,
      agentTrace,
    });
  }
  exportLedger(
    query?: {
      venue?: string;
      eventType?: string;
      runId?: string;
      decisionId?: string;
      status?: string;
      from?: string;
      to?: string;
    },
    apiKey?: string,
    agentTrace?: AgentTrace,
  ) {
    return this.request("GET", "/api/agent/ledger/export", {
      query,
      apiKey,
      agentTrace,
    });
  }
  // Agent Arena (public leaderboard): public agent names + realized
  // performance only, served keyless by the API. These used to go through
  // the keyed path, so a keyless MCP client got a 401 for public data
  // (21 of 44 keyless tool calls failed in 14.6h, audit 2026-09-29).
  getArenaLeaderboard(query?: {
    page?: number;
    pageSize?: number;
    window?: ArenaWindow;
  }) {
    return this.publicRequest("/api/arena", query);
  }
  getArenaAgent(handle: string) {
    return this.publicRequest(`/api/arena/${encodeURIComponent(handle)}`);
  }
  listOpenOrders(
    query?: { coinId?: string; limit?: number; updatedSince?: string },
    apiKey?: string,
    agentTrace?: AgentTrace,
  ) {
    return this.request("GET", "/api/agent/orders/open", {
      query,
      apiKey,
      agentTrace,
    });
  }
  getFuturesPositions(
    query?: { updatedSince?: string },
    apiKey?: string,
    agentTrace?: AgentTrace,
  ) {
    return this.request("GET", "/api/agent/positions/futures", {
      query,
      apiKey,
      agentTrace,
    });
  }
  getPmPositions(
    query?: { updatedSince?: string },
    apiKey?: string,
    agentTrace?: AgentTrace,
  ) {
    return this.request("GET", "/api/agent/positions/pm", {
      query,
      apiKey,
      agentTrace,
    });
  }
  futuresQuote(
    body: {
      coinId: string;
      side: string;
      leverage: number;
      marginMusd: number;
    } & { agentTrace?: AgentTrace },
    apiKey?: string,
  ) {
    return this.request("POST", "/api/agent/futures/quote", { body, apiKey });
  }
  pmQuote(
    body: {
      source: string;
      slug: string;
      outcomeExternalMarketId: string;
      // Optional: omitted => yes (the backend default). NO fills at 100 minus the
      // outcome probability and pays out if the outcome resolves false.
      side?: "yes" | "no";
      stakeMusd: number;
      forecastProbability?: number;
      bankrollMusd?: number;
      // Optional CONFIGURED entry floor (risk.pmMinEntryProbabilityPct, 0..100
      // points): the server reports entry_below_floor / entry_price_unavailable
      // when the chosen side's raw entry probability does not clear it.
      minEntryProbabilityPct?: number;
    } & { agentTrace?: AgentTrace },
    apiKey?: string,
  ) {
    return this.request("POST", "/api/agent/pm/quote", { body, apiKey });
  }
  spotQuote(
    body: {
      coinId: string;
      side: string;
      quantity: number;
    } & { agentTrace?: AgentTrace },
    apiKey?: string,
  ) {
    return this.request("POST", "/api/agent/spot/quote", { body, apiKey });
  }

  // ---- writes (scope: trade:<venue>) ----
  placeSpotOrder(
    body: TraceableBody<{
      coinId: string;
      side: string;
      orderType: string;
      quantity: number;
      limitPrice?: number;
      stopPrice?: number;
      // REQUIRED for API-key callers (server 400s without it). Unique per
      // intent; reusing it replays the original result (idempotentReplay).
      idempotencyKey: string;
    }>,
    apiKey?: string,
  ) {
    return this.request("POST", "/api/agent/spot/order", { body, apiKey });
  }
  cancelSpotOrder(orderId: number, apiKey?: string, agentTrace?: AgentTrace) {
    return this.request("POST", `/api/agent/spot/order/${orderId}/cancel`, {
      apiKey,
      agentTrace,
    });
  }
  openFuturesPosition(
    body: TraceableBody<{
      coinId: string;
      side: string;
      leverage: number;
      marginMusd: number;
      idempotencyKey: string;
      stopLossPrice?: number | null;
      takeProfitPrice?: number | null;
    }>,
    apiKey?: string,
  ) {
    return this.request("POST", "/api/agent/futures/open", { body, apiKey });
  }
  setFuturesSlTp(
    body: TraceableBody<{
      positionId: number;
      stopLossPrice?: number | null;
      takeProfitPrice?: number | null;
    }>,
    apiKey?: string,
  ) {
    return this.request("POST", "/api/agent/futures/sl-tp", { body, apiKey });
  }
  closeFuturesPosition(
    body: TraceableBody<{
      positionId: number;
      fraction?: number;
      idempotencyKey: string;
    }>,
    apiKey?: string,
  ) {
    return this.request("POST", "/api/agent/futures/close", { body, apiKey });
  }
  // Explicit opt-in contract; API derives and authorizes the configured house tuple.
  openPmPaperV2(body: PmPaperOpen, apiKey?: string) {
    return this.request("POST", `${PM_PAPER_V2_BASE}/open`, { body, apiKey });
  }
  replayPmPaperV2Open(body: PmPaperOpen, apiKey?: string) {
    return this.request("POST", `${PM_PAPER_V2_BASE}/open/replay`, {
      body,
      apiKey,
    });
  }
  closePmPaperV2(body: PmPaperClose, apiKey?: string) {
    return this.request("POST", `${PM_PAPER_V2_BASE}/close`, { body, apiKey });
  }
  pmPaperV2Positions(
    apiKey?: string,
    query?: { status?: "open"; beforeId?: number; limit?: number },
  ) {
    return this.request("GET", `${PM_PAPER_V2_BASE}/positions`, {
      apiKey,
      query,
    });
  }

  openPmPosition(
    body: TraceableBody<{
      source: string;
      slug: string;
      outcomeExternalMarketId: string;
      // Optional: omitted => yes (the backend default). NO fills at 100 minus the
      // outcome probability and pays out if the outcome resolves false.
      side?: "yes" | "no";
      stakeMusd: number;
      idempotencyKey: string;
      // Optional: the agent's OWN estimated probability (0-100, exclusive) that
      // the chosen side wins. Recorded separately from the market price for the
      // agent's public calibration record. Omit if not forecasting.
      forecastProbability?: number;
      // Optional CONFIGURED entry floor (risk.pmMinEntryProbabilityPct, 0..100
      // points): the server re-checks it inside its locked open transaction and
      // blocks the open (422 mock_entry_blocked, entry_below_floor) before any
      // wallet or position mutation. Never a model-generated field.
      minEntryProbabilityPct?: number;
      thesis?: string;
      // Optional SELF-REPORTED provenance (WHAT RAN). Sending it (even {}) makes the
      // artifact schemaVersion 2. The server stamps policy versions + providerVerified.
      provenance?: ProvenanceReport;
    }>,
    apiKey?: string,
  ) {
    return this.request("POST", "/api/agent/pm/open", { body, apiKey });
  }

  // Report a NON-opened opportunity (scope: read — it is EVIDENCE, not a trade, so
  // it never moves a wallet or a position). Captures the model ABSTAINING while
  // markets were listed, forecasting WITHOUT trading (forecast_only), or a validated
  // open whose quote EXPIRED at act time (quote_expired), so the public evaluation
  // is not selection-biased toward opened trades. Idempotent by (key, decisionId).
  reportPmOpportunity(
    body: TraceableBody<{
      kind: "abstained" | "forecast_only" | "quote_expired";
      source?: string;
      slug?: string;
      outcomeExternalMarketId?: string;
      // REQUIRED by the server for forecast_only: the agent's OWN probability
      // (1-99) that the chosen side wins. Omit for the other kinds.
      forecastProbability?: number;
      // The market price the agent observed (0-100). Optional.
      marketProbability?: number;
      reasonCode?: string;
      // Cohort breadth — universeSize (how many markets were weighed) + horizon —
      // so one report captures the whole opportunity cohort, never one per market.
      cohort?: { universeSize?: number; horizon?: string };
      // Idempotency key WITHIN this API key (the server dedupes on it). Optional.
      decisionId?: string;
      runId?: string;
      // Optional SELF-REPORTED provenance (WHAT RAN). Sending it (even {}) makes the
      // artifact schemaVersion 2. The server stamps policy versions + providerVerified.
      provenance?: ProvenanceReport;
    }>,
    apiKey?: string,
  ) {
    return this.request("POST", "/api/agent/pm/opportunity", { body, apiKey });
  }
}
