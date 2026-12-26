// BYO-model provider layer. The user's model API key comes from the ENV ONLY,
// never from an agent file. One call returns one chunk of text that must be a
// single structured-JSON decision (parsed in decision.ts). No free-form tool
// execution — the model only proposes; the runner disposes.

import { AgentSpec, ProviderName } from "./types.js";
import { retryAfterSeconds } from "../retryAfter.js";
import {
  parseDecisionForContract,
  type ActionsStringDiagnostic,
} from "./decision.js";
import {
  chatShapeFor,
  buildChatBody,
  withJsonContentTransport,
  canRetrySuperToolOutput,
  DECISION_TOOL_NAME,
  NVIDIA_BASE_URL as CAP_NVIDIA_BASE_URL,
  type DecisionActionExclusion,
} from "./providerCapabilities.js";

// Provider-reported token usage of one decision. promptTokens/completionTokens
// are what every provider reports; the cache fields are present only when the
// provider reports them (Anthropic). Anthropic's input_tokens excludes cached
// tokens, so promptTokens + cache reads + cache writes is the whole prompt.
// Thinking is billed as output and is included in completionTokens.
export interface ProviderUsage {
  promptTokens: number;
  completionTokens: number;
  cacheReadTokens?: number;
  // Total cache creation, and its split by cache TTL when reported.
  cacheWriteTokens?: number;
  cacheWrite5mTokens?: number;
  cacheWrite1hTokens?: number;
}

interface AnthropicUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation?: {
    ephemeral_5m_input_tokens?: number;
    ephemeral_1h_input_tokens?: number;
  };
}

// A token count as Anthropic reports it: a non-negative safe integer. Zero
// is a real count; anything else (missing, null, negative, NaN, fractional,
// a string) is malformed.
function exactCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;
}

// Anthropic usage, including prompt-cache reads and writes (and the 5m/1h
// write split) when reported. Strict, because paid metering prices it (root
// review of #118): input_tokens and output_tokens are mandatory, and a
// malformed reported field (mandatory or cache) makes the WHOLE usage unknown
// (undefined), never zero, so the call is metered uncertain instead of free.
// Cache fields the response does not carry at all stay absent. A reported
// write total must equal its 5m/1h split; a split without a total implies it.
export function anthropicUsage(raw: unknown): ProviderUsage | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return undefined;
  const u = raw as AnthropicUsage & Record<string, unknown>;
  const promptTokens = exactCount(u.input_tokens);
  const completionTokens = exactCount(u.output_tokens);
  if (promptTokens === undefined || completionTokens === undefined)
    return undefined;
  const usage: ProviderUsage = { promptTokens, completionTokens };
  const optional = (value: unknown): number | undefined | null =>
    value === undefined ? undefined : (exactCount(value) ?? null);
  const cacheRead = optional(u.cache_read_input_tokens);
  const cacheWrite = optional(u.cache_creation_input_tokens);
  let write5m: number | undefined | null;
  let write1h: number | undefined | null;
  if (u.cache_creation !== undefined) {
    const split = u.cache_creation as unknown;
    if (typeof split !== "object" || split === null || Array.isArray(split))
      return undefined;
    const s = split as Record<string, unknown>;
    write5m = optional(s.ephemeral_5m_input_tokens);
    write1h = optional(s.ephemeral_1h_input_tokens);
  }
  if ([cacheRead, cacheWrite, write5m, write1h].includes(null))
    return undefined;
  if (write5m != null || write1h != null) {
    const splitTotal = (write5m ?? 0) + (write1h ?? 0);
    if (cacheWrite != null && cacheWrite !== splitTotal) return undefined;
    usage.cacheWriteTokens = splitTotal;
    if (write5m != null) usage.cacheWrite5mTokens = write5m;
    if (write1h != null) usage.cacheWrite1hTokens = write1h;
  } else if (cacheWrite != null) {
    usage.cacheWriteTokens = cacheWrite;
  }
  if (cacheRead != null) usage.cacheReadTokens = cacheRead;
  return usage;
}

export interface DecideInput {
  system: string;
  user: string;
  /** Optional equivalent presentation for explicitly verified hosted routes. */
  compactUser?: string;
  maxTokens?: number;
  // Abort the model call after this many ms so a slow/hung provider can never
  // bleed past the agent's cadence. Default DEFAULT_TIMEOUT_MS.
  timeoutMs?: number;
  // Action variants a schema-enforcing route must not offer this cycle (the
  // runner withholds futures_open when futures capacity is spent). Transport
  // only: parseDecision still validates against the full contract.
  excludeActionTypes?: readonly DecisionActionExclusion[];
  // Set only for an agent that opted in (spec.constrainPositionIds): the open
  // futures position ids a schema-enforcing route may name this cycle.
  // Transport only, like excludeActionTypes.
  allowedPositionIds?: readonly number[];
  decisionContract?: "pm_paper_v2";
  // The agent keeps the first prompt (RunnerDeps.promptV1): a schema-enforcing
  // route sends the decision contract that belongs to it.
  promptV1?: boolean;
}

export interface DecideRouteAttempt {
  provider: string;
  model: string;
  outcome: "success" | "failed" | "deferred";
  failureClass?: "capacity" | "permanent" | "transient" | "malformed";
  status?: number;
  retryAfterMs?: number;
  latencyMs: number;
  error?: string;
  responseSource?: "tool_call" | "content_fallback" | "content";
  actionsStringDiagnostic?: ActionsStringDiagnostic;
  /** Scheduler admission categories, never free-form provider error text. */
  admissionReasons?: Array<
    | "request_budget"
    | "token_budget"
    | "concurrency"
    | "shared_key_cooldown"
    | "model_cooldown"
  >;
}

export interface DecideRouteMeta {
  policyVersion: string;
  profile: "fast" | "strong" | "configured";
  effectiveProvider?: string;
  effectiveModel?: string;
  reason:
    | "configured"
    | "configured_direct"
    | "circuit_fallback"
    | "capacity_fallback"
    | "provider_fallback"
    | "malformed_fallback"
    | "byo";
  attempts: DecideRouteAttempt[];
}

export type DecideResult =
  | {
      ok: true;
      text: string;
      // Provenance of the consumed decision text only, never model content.
      // content_fallback means a forced tool route returned usable content
      // without arguments for the named decision tool.
      responseSource?: "tool_call" | "content_fallback" | "content";
      // Provider-reported token usage when available (for slice-2 metering).
      usage?: ProviderUsage;
      route?: DecideRouteMeta;
    }
  | {
      ok: false;
      error: string;
      // An HTTP-success response can still be an incomplete decision. Never
      // execute a valid-looking prefix or retry it as a server refusal.
      failureClass?: "malformed";
      usage?: ProviderUsage;
      // Structured failure metadata (slice A2, Codex amendment 2026-08-26):
      // the router must classify 429 (capacity: fall back / cool down NOW)
      // separately from 5xx/timeout (transient thresholds) without string
      // sniffing. Absent on network/timeout errors that carry no response.
      status?: number;
      // Parsed Retry-After (seconds or HTTP-date form), capped; the capacity
      // layer treats it as the provider's own cooldown request.
      retryAfterMs?: number;
      // Only a fully consumed, explicitly retryable HTTP server-error response.
      // A known 5xx with a failed/hung body must not turn a transport error into
      // a retry merely because headers arrived before the failure.
      retryableHttpFailure?: true;
      // True when no provider call happened (all eligible routes were held or
      // over shared capacity). This is backpressure, not a model failure.
      deferred?: boolean;
      route?: DecideRouteMeta;
    };

export interface Provider {
  label: string;
  decide(input: DecideInput): Promise<DecideResult>;
}

export interface ProviderEnv {
  ANTHROPIC_API_KEY?: string;
  OPENAI_API_KEY?: string;
  GROQ_API_KEY?: string;
  NVIDIA_API_KEY?: string;
  GEMINI_API_KEY?: string;
  MODEL_API_KEY?: string;
}

// NVIDIA NIM is OpenAI-compatible; the `nvidia` preset hard-wires the hosted
// endpoint so an agent only needs `{ provider: nvidia, name: "<model id>" }`.
const NVIDIA_BASE_URL = CAP_NVIDIA_BASE_URL;

// Gemini exposes an OpenAI-compatible surface, so the `gemini` preset hard-wires
// its hosted endpoint — an agent only needs `{ provider: gemini, name: "gemini-2.0-flash" }`
// plus a GEMINI_API_KEY. The free tier (no credit card, generous Flash quota) makes
// it the easiest key a USER can bring for their OWN agent — and a per-user key means
// each agent draws on its own quota, which is how the fleet actually scales.
const GEMINI_BASE_URL =
  "https://generativelanguage.googleapis.com/v1beta/openai";

// Cap any single model call so a hung provider can't block an agent forever — but
// generously. The scheduler runs cycles SEQUENTIALLY per agent (it locks the row
// while a cycle runs and schedules the next from COMPLETION, not from claim), so a
// slow call no longer overlaps the next cadence; it just delays it. That lets the
// cap be long enough for a large model (e.g. a 70B on a busy free key) to finish
// and ACT, instead of being killed mid-thought and counted as a failure. On a real
// timeout the call still aborts -> a model failure -> retried next cadence (and the
// disable threshold is now far more tolerant of the odd flaky cycle).
// 5 minutes. Sequential scheduling (the scheduler RUN-LOCKS an agent while a cycle
// runs and reschedules the NEXT from completion) means a slow call never overlaps
// the next cadence — it just delays it. So a generous timeout lets a busy free 70B
// finish and ACT instead of being killed mid-thought and counted as a failure
// (the recurring Leo/70B timeout). A real hang still aborts -> retried next cadence.
// MUST stay below the scheduler's RUN_LOCK_SECONDS and HEARTBEAT_STALE_MS.
const DEFAULT_TIMEOUT_MS = 300_000;
const RETRYABLE_SERVER_STATUSES = new Set([500, 502, 503, 504]);

/** Keep direct and routed cycle evidence consistent about NVIDIA backpressure. */
export function classifyProviderFailure(
  result: Extract<DecideResult, { ok: false }>,
): "capacity" | "permanent" | "transient" | "malformed" {
  if (result.failureClass === "malformed") return "malformed";
  if (
    result.status === 429 ||
    (result.status === 503 &&
      /resourceexhausted|worker local total request limit/i.test(
        result.error ?? "",
      ))
  )
    return "capacity";
  if (result.status === 404 || result.status === 410) return "permanent";
  return "transient";
}

// Per-route request quirks (reasoning toggles, token param, temperature) live
// in the capability table — providerCapabilities.ts is the single source; this
// module only assembles and sends.

// One deadline covers both headers AND response-body consumption. fetch resolves
// at headers, so clearing a fetch-only timer there leaves text/json unbounded.
// Abort native I/O and race the deadline as well: an injected implementation that
// ignores AbortSignal must still release the caller rather than its run lock.
async function withProviderTimeout<T>(
  timeoutMs: number,
  operation: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(
        Object.assign(new Error("model deadline exceeded"), {
          name: "AbortError",
        }),
      );
      controller.abort();
    }, timeoutMs);
  });
  try {
    return await Promise.race([operation(controller.signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

function callError(err: unknown, timeoutMs: number): string {
  if (err instanceof Error && err.name === "AbortError") {
    return `model call timed out after ${timeoutMs}ms`;
  }
  return err instanceof Error ? err.message : String(err);
}

// Error text reaches retained cycle evidence. Redact before truncating so a
// credential crossing the size boundary cannot leave a partial key behind.
function safeProviderError(text: string, apiKey: string): string {
  return (apiKey ? text.split(apiKey).join("[redacted]") : text)
    .replace(/Bearer\s+[^\s"'<>\\]+/gi, "Bearer [redacted]")
    .replace(
      /(?:nvapi-|crk_live_|sk-|sk_live_|ghp_|AIza)[A-Za-z0-9_-]+/g,
      "[redacted]",
    )
    .replace(
      /eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,
      "[redacted]",
    )
    .replace(
      /((?:api[_-]?key|access[_-]?token|password|secret)["']?\s*[:=]\s*["']?)[^\s"',}&<>]+/gi,
      "$1[redacted]",
    )
    .slice(0, 2000);
}

// Parse a Retry-After header (delta-seconds or HTTP-date) into ms, capped at
// one hour — a provider asking for more is treated as "an hour, then re-probe".
const RETRY_AFTER_CAP_MS = 3_600_000;
function retryAfterMs(res: Response): number | undefined {
  const seconds = retryAfterSeconds(res.headers.get("retry-after"));
  return seconds === undefined
    ? undefined
    : Math.min(Math.round(seconds * 1000), RETRY_AFTER_CAP_MS);
}

function envKey(provider: ProviderName, env: ProviderEnv): string | undefined {
  switch (provider) {
    case "anthropic":
      return env.ANTHROPIC_API_KEY;
    case "openai":
      return env.OPENAI_API_KEY;
    case "groq":
      return env.GROQ_API_KEY;
    case "nvidia":
      return env.NVIDIA_API_KEY ?? env.MODEL_API_KEY;
    case "gemini":
      return env.GEMINI_API_KEY ?? env.MODEL_API_KEY;
    case "openai-compatible":
      return env.MODEL_API_KEY ?? env.OPENAI_API_KEY;
    case "mechanical":
      return undefined; // no LLM, no key — selectProvider short-circuits before this matters
  }
}

function baseUrlFor(provider: ProviderName, configured?: string): string {
  switch (provider) {
    case "openai":
      return "https://api.openai.com/v1";
    case "groq":
      return "https://api.groq.com/openai/v1";
    case "nvidia":
      return NVIDIA_BASE_URL;
    case "gemini":
      return GEMINI_BASE_URL;
    case "openai-compatible":
      return (configured ?? "").replace(/\/+$/, "");
    case "anthropic":
      return "https://api.anthropic.com/v1";
    case "mechanical":
      return ""; // never used — mechanical agents make no HTTP call
  }
}

// Non-LLM stub for the mechanical BENCHMARK agents. It satisfies the Provider
// contract so the deps stay non-null, but decide() is NEVER invoked: runCycle
// detects a mechanical agent and computes the decision deterministically before
// the provider is asked. If it is ever called, it fails closed (loudly) rather
// than silently pretending to reason.
class MechanicalProvider implements Provider {
  label: string;
  constructor(strategy: string) {
    this.label = `mechanical/${strategy}`;
  }
  async decide(): Promise<DecideResult> {
    return {
      ok: false,
      error:
        "mechanical benchmark provider has no model — runCycle must short-circuit before decide() (this call is a bug)",
    };
  }
}

// Newer Claude models count their thinking inside this limit, so a smaller one
// can cut the decision off. Only a configured Anthropic model reads it: every
// other provider keeps its own default, which the hosted capacity math reserves.
const ANTHROPIC_DEFAULT_MAX_TOKENS = 4_096;

class AnthropicProvider implements Provider {
  label: string;
  constructor(
    private model: string,
    private apiKey: string,
    private fetchFn: typeof fetch,
  ) {
    this.label = `anthropic/${model}`;
  }
  async decide(input: DecideInput): Promise<DecideResult> {
    const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    let failureResponse: Response | undefined;
    try {
      return await withProviderTimeout(
        timeoutMs,
        async (signal): Promise<DecideResult> => {
          const res = await this.fetchFn(
            "https://api.anthropic.com/v1/messages",
            {
              method: "POST",
              signal,
              headers: {
                "x-api-key": this.apiKey,
                "anthropic-version": "2023-06-01",
                "content-type": "application/json",
              },
              body: JSON.stringify({
                model: this.model,
                max_tokens: input.maxTokens ?? ANTHROPIC_DEFAULT_MAX_TOKENS,
                system: input.system,
                messages: [{ role: "user", content: input.user }],
              }),
            },
          );
          if (!res.ok) {
            failureResponse = res;
            return {
              ok: false,
              // Cap the upstream body: it lands in agent_cycles.skip_reason, so an
              // unbounded provider error page must not bloat the ledger row.
              error: `anthropic HTTP ${res.status}: ${safeProviderError(await res.text(), this.apiKey)}`,
              status: res.status,
              retryAfterMs: retryAfterMs(res),
            };
          }
          const json = (await res.json()) as {
            content?: Array<{ text?: string }>;
            stop_reason?: string | null;
            usage?: AnthropicUsage;
          };
          const text = json.content?.map((c) => c.text ?? "").join("") ?? "";
          // Absent or malformed usage is undefined (unknown), never zero.
          const usage = anthropicUsage(json.usage);
          if (
            json.stop_reason === "max_tokens" ||
            json.stop_reason === "model_context_window_exceeded"
          ) {
            return {
              ok: false,
              failureClass: "malformed",
              error:
                json.stop_reason === "max_tokens"
                  ? "provider returned incomplete decision (output token limit)"
                  : "provider returned incomplete decision (context window limit)",
              usage,
            };
          }
          return text
            ? { ok: true, text, usage, responseSource: "content" }
            : // Answered (and billed) with nothing usable: keep the usage.
              {
                ok: false,
                error: "anthropic returned empty content",
                ...(usage ? { usage } : {}),
              };
        },
      );
    } catch (err) {
      return {
        ok: false,
        error: safeProviderError(
          failureResponse
            ? `anthropic HTTP ${failureResponse.status}: ${callError(err, timeoutMs)}`
            : callError(err, timeoutMs),
          this.apiKey,
        ),
        ...(failureResponse
          ? {
              status: failureResponse.status,
              retryAfterMs: retryAfterMs(failureResponse),
            }
          : {}),
      };
    }
  }
}

// Per-route request options a host scheduler may set. Absent = the default
// capability shape for the route.
export interface ProviderRouteOptions {
  // Send a Nemotron route's decision as JSON content, not a forced tool call.
  // Ignored for every other model family. A function is evaluated on every
  // request (so a time-boxed trial ends without rebuilding the provider); a
  // throwing function means the default transport.
  nemotronJsonContent?: boolean | (() => boolean);
}

function wantsJsonContent(options: ProviderRouteOptions): boolean {
  const v = options.nemotronJsonContent;
  if (typeof v !== "function") return v === true;
  try {
    return v() === true;
  } catch {
    return false;
  }
}

class OpenAiCompatProvider implements Provider {
  label: string;
  constructor(
    private provider: ProviderName,
    private model: string,
    private apiKey: string,
    private baseUrl: string,
    private fetchFn: typeof fetch,
    private options: ProviderRouteOptions = {},
  ) {
    this.label = `${baseUrl}/${model}`;
  }
  async decide(input: DecideInput): Promise<DecideResult> {
    const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const baseShape = chatShapeFor(this.provider, this.model, this.baseUrl);
    const shape = wantsJsonContent(this.options)
      ? withJsonContentTransport(baseShape)
      : baseShape;
    let failureResponse: Response | undefined;
    try {
      return await withProviderTimeout(
        timeoutMs,
        async (signal): Promise<DecideResult> => {
          const res = await this.fetchFn(`${this.baseUrl}/chat/completions`, {
            method: "POST",
            signal,
            headers: {
              Authorization: `Bearer ${this.apiKey}`,
              "content-type": "application/json",
            },
            body: JSON.stringify(
              buildChatBody(shape, {
                model: this.model,
                system: input.system,
                user: input.user,
                maxTokens: input.maxTokens ?? 1024,
                excludeActionTypes: input.excludeActionTypes,
                allowedPositionIds: input.allowedPositionIds,
                decisionContract: input.decisionContract,
                promptV1: input.promptV1,
              }),
            ),
          });
          if (!res.ok) {
            failureResponse = res;
            return {
              ok: false,
              // Cap the upstream body: it lands in agent_cycles.skip_reason, so an
              // unbounded provider error page must not bloat the ledger row.
              error: `provider HTTP ${res.status}: ${safeProviderError(await res.text(), this.apiKey)}`,
              status: res.status,
              retryAfterMs: retryAfterMs(res),
              ...(RETRYABLE_SERVER_STATUSES.has(res.status)
                ? { retryableHttpFailure: true as const }
                : {}),
            };
          }
          const json = (await res.json()) as {
            choices?: Array<{
              finish_reason?: string | null;
              message?: {
                content?: string | null;
                tool_calls?: Array<{
                  function?: { name?: string; arguments?: string };
                }>;
              };
            }>;
            usage?: { prompt_tokens?: number; completion_tokens?: number };
          };
          const message = json.choices?.[0]?.message;
          const decisionArguments = message?.tool_calls?.find(
            (call) => call.function?.name === DECISION_TOOL_NAME,
          )?.function?.arguments;
          const text = decisionArguments ?? message?.content ?? "";
          const usage = json.usage
            ? {
                promptTokens: json.usage.prompt_tokens ?? 0,
                completionTokens: json.usage.completion_tokens ?? 0,
              }
            : undefined;
          if (json.choices?.[0]?.finish_reason === "length") {
            return {
              ok: false,
              failureClass: "malformed",
              error:
                "provider returned incomplete decision (output token limit)",
              usage,
            };
          }
          return text
            ? {
                ok: true,
                text,
                usage,
                responseSource:
                  decisionArguments != null
                    ? "tool_call"
                    : shape.jsonSchemaTransport === "tool_call"
                      ? "content_fallback"
                      : "content",
              }
            : { ok: false, error: "provider returned empty content" };
        },
      );
    } catch (err) {
      return {
        ok: false,
        error: safeProviderError(
          failureResponse
            ? `provider HTTP ${failureResponse.status}: ${callError(err, timeoutMs)}`
            : callError(err, timeoutMs),
          this.apiKey,
        ),
        ...(failureResponse
          ? {
              status: failureResponse.status,
              retryAfterMs: retryAfterMs(failureResponse),
            }
          : {}),
      };
    }
  }
}

// Direct NVIDIA recovery has one shared two-call/deadline budget. Explicit
// server refusals retry the original request; rejected Super tool encoding
// retries JSON content on the same configured route. The shared router owns
// its own admission budget and MUST NOT receive this wrapper. No model
// substitution or repair/coercion of a rejected decision is allowed.
class SameModelRetryProvider implements Provider {
  readonly label: string;

  constructor(
    private readonly delegate: Provider,
    private readonly provider: ProviderName,
    private readonly model: string,
    private readonly contentRetry?: Provider,
    private readonly baseUrl?: string,
  ) {
    this.label = delegate.label;
  }

  async decide(input: DecideInput): Promise<DecideResult> {
    const started = Date.now();
    const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const first = await this.delegate.decide(input);
    const firstFinished = Date.now();
    const parsedFirst = first.ok
      ? parseDecisionForContract(first.text, input.decisionContract)
      : undefined;
    const retryContent =
      first.ok &&
      parsedFirst?.ok === false &&
      this.contentRetry !== undefined &&
      canRetrySuperToolOutput(
        { provider: this.provider, model: this.model, baseUrl: this.baseUrl },
        first.responseSource,
        parsedFirst.actionsStringDiagnostic,
      );
    if (!retryContent && (first.ok || !first.retryableHttpFailure)) {
      return first;
    }
    const delayMs = retryContent
      ? 0
      : Math.max(1000, first.ok ? 0 : (first.retryAfterMs ?? 0));
    // Honor the provider's cooldown; a long one waits for the next cycle. Both
    // attempts and this backoff share the ORIGINAL deadline, never two 5m caps.
    if (delayMs > 5000 || delayMs >= timeoutMs - (firstFinished - started)) {
      return first;
    }
    if (delayMs > 0)
      await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
    const retryStarted = Date.now();
    const remainingMs = timeoutMs - (retryStarted - started);
    if (remainingMs <= 0) return first;

    const retryResult = await (
      retryContent ? this.contentRetry! : this.delegate
    ).decide({
      ...input,
      timeoutMs: remainingMs,
    });
    const parsedRetry = retryResult.ok
      ? parseDecisionForContract(retryResult.text, input.decisionContract)
      : undefined;
    const result: DecideResult =
      retryResult.ok && parsedRetry?.ok === false
        ? {
            ok: false,
            failureClass: "malformed",
            error: parsedRetry.error,
            usage: retryResult.usage,
          }
        : retryResult;
    const attempt = (
      res: DecideResult,
      latencyMs: number,
    ): DecideRouteAttempt => {
      const parsed = res.ok
        ? parseDecisionForContract(res.text, input.decisionContract)
        : undefined;
      return {
        provider: this.provider,
        model: this.model,
        outcome: res.ok && parsed?.ok ? "success" : "failed",
        latencyMs,
        ...(res.ok ? { responseSource: res.responseSource } : {}),
        ...(parsed?.ok === false
          ? {
              failureClass: "malformed" as const,
              error: parsed.error,
              actionsStringDiagnostic: parsed.actionsStringDiagnostic,
            }
          : {}),
        ...(!res.ok
          ? {
              error: res.error,
              status: res.status,
              retryAfterMs: res.retryAfterMs,
              failureClass:
                res.failureClass ??
                (classifyProviderFailure(res) === "capacity"
                  ? ("capacity" as const)
                  : res.status !== undefined && res.status < 500
                    ? ("permanent" as const)
                    : ("transient" as const)),
            }
          : {}),
      };
    };
    // Sum reported usage from both physical calls, including rejected output.
    // Missing usage is unknown, not evidence that a request consumed no tokens.
    const usage =
      first.usage || result.usage
        ? {
            promptTokens:
              (first.usage?.promptTokens ?? 0) +
              (result.usage?.promptTokens ?? 0),
            completionTokens:
              (first.usage?.completionTokens ?? 0) +
              (result.usage?.completionTokens ?? 0),
          }
        : undefined;
    return {
      ...result,
      ...(usage ? { usage } : {}),
      route: {
        policyVersion: "coinrithm.configured-same-model-retry.v3",
        profile: "configured",
        effectiveProvider: this.provider,
        effectiveModel: this.model,
        reason: "configured_direct",
        attempts: [
          attempt(first, firstFinished - started),
          attempt(retryResult, Date.now() - retryStarted),
        ],
      },
    };
  }
}

// Build the provider from the spec's model block + env key. Throws a clear
// error if no model is configured (self-host requires one) or the env key is
// missing. fetch is injectable for tests.
export function selectProvider(
  spec: AgentSpec,
  env: ProviderEnv,
  fetchFn: typeof fetch = fetch,
  options: ProviderRouteOptions = {},
): Provider {
  if (!spec.model) {
    throw new Error(
      "no model configured: set model.provider + model.name in the agent (self-host needs an explicit model)",
    );
  }
  const { provider, name, baseUrl } = spec.model;
  // Mechanical benchmark agents need NO model key: they never call a model. Return
  // the stub before the env-key requirement so a benchmark can be constructed with
  // no ANTHROPIC/NVIDIA/etc. key present.
  if (provider === "mechanical") return new MechanicalProvider(name);
  const key = envKey(provider, env);
  if (!key) {
    const varName =
      provider === "anthropic"
        ? "ANTHROPIC_API_KEY"
        : provider === "groq"
          ? "GROQ_API_KEY"
          : provider === "nvidia"
            ? "NVIDIA_API_KEY"
            : provider === "gemini"
              ? "GEMINI_API_KEY"
              : "OPENAI_API_KEY / MODEL_API_KEY";
    throw new Error(
      `missing model API key: set ${varName} in the environment (never in an agent file)`,
    );
  }
  if (provider === "anthropic")
    return new AnthropicProvider(name, key, fetchFn);
  const resolvedBase = baseUrlFor(provider, baseUrl);
  if (!resolvedBase) {
    throw new Error("openai-compatible provider needs model.baseUrl");
  }
  const direct = new OpenAiCompatProvider(
    provider,
    name,
    key,
    resolvedBase,
    fetchFn,
    options,
  );
  return provider === "nvidia"
    ? new SameModelRetryProvider(
        direct,
        provider,
        name,
        new OpenAiCompatProvider(provider, name, key, resolvedBase, fetchFn, {
          nemotronJsonContent: true,
        }),
        baseUrl,
      )
    : direct;
}

// Build a provider for an EXPLICIT route + raw key (no spec, no env) — the
// decision probe's entry point. Same classes as selectProvider, so a probe
// exercises byte-identical request shapes to a real cycle.
export function providerForRoute(
  route: {
    provider: ProviderName;
    model: string;
    baseUrl?: string | null;
  },
  apiKey: string,
  fetchFn: typeof fetch = fetch,
  options: ProviderRouteOptions = {},
): Provider {
  if (route.provider === "mechanical")
    return new MechanicalProvider(route.model);
  if (route.provider === "anthropic")
    return new AnthropicProvider(route.model, apiKey, fetchFn);
  const resolvedBase = baseUrlFor(route.provider, route.baseUrl ?? undefined);
  if (!resolvedBase) {
    throw new Error("openai-compatible route needs a baseUrl");
  }
  return new OpenAiCompatProvider(
    route.provider,
    route.model,
    apiKey,
    resolvedBase,
    fetchFn,
    options,
  );
}
