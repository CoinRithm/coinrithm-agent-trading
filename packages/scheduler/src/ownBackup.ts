import type { Pool } from "pg";
import {
  classifyProviderFailure,
  providerForRoute,
  type DecideInput,
  type DecideResult,
  type DecideRouteAttempt,
  type Provider,
  type ProviderName,
} from "@coinrithm/mcp-trading/engine";
import type { AgentRow } from "./db.js";
import type { Config } from "./config.js";
import { decrypt } from "./crypto.js";
import { checkPublicHttpsUrl, publicFetch } from "./publicEgress.js";

type Route = {
  provider: ProviderName;
  model: string;
  baseUrl: string | null;
  key: string;
};
const providers = new Set([
  "openai",
  "groq",
  "nvidia",
  "anthropic",
  "gemini",
  "openai-compatible",
]);
const fixedFetch: typeof fetch = (url, init) =>
  fetch(url, { ...init, redirect: "error" });

function unpack(
  blob: string,
  revision: string,
  agent: AgentRow,
  config: Config,
): Route {
  const d = JSON.parse(decrypt(blob, config.encryptionKey));
  const r: Route = d.route;
  if (
    d.kind !== "backup-v1" ||
    d.revision !== revision ||
    d.agentId !== agent.id ||
    d.userId !== agent.ownerUserId ||
    !providers.has(r.provider) ||
    typeof r.model !== "string" ||
    !r.model.trim() ||
    r.model.length > 120 ||
    typeof r.key !== "string" ||
    !r.key.trim() ||
    r.key.length > 300 ||
    /[\r\n]/.test(r.key + r.model) ||
    r.model.includes(r.key)
  )
    throw new Error("Invalid backup");
  if (r.provider === "openai-compatible") {
    if (
      typeof r.baseUrl !== "string" ||
      /[?#]/.test(r.baseUrl) ||
      r.baseUrl.includes(r.key)
    )
      throw new Error("Invalid endpoint");
    checkPublicHttpsUrl(r.baseUrl);
  } else if (r.baseUrl !== null) throw new Error("Invalid endpoint");
  return r;
}

// Snapshot only the enrollment ID. A pause, route change, key rotation or
// removal during the primary call must stop a second dispatch.
async function lookup(pool: Pool, a: AgentRow, revision?: string) {
  const query = {
    text: `SELECT b.revision::text ${revision ? ", b.route_enc AS encrypted" : ""}
       FROM agent_runtime.agent_backup_routes b JOIN agent_runtime.agents a
         ON a.id=b.agent_id AND a.owner_user_id=b.owner_user_id
       WHERE a.id=$1 AND a.owner_user_id=$2 AND a.status='active' AND a.is_house=false
         AND a.brain_key_enc=$3 AND a.model_provider=$4 AND a.model_name=$5
         AND a.model_base_url IS NOT DISTINCT FROM $6
         AND (a.spec->'pinnedModel') IS DISTINCT FROM 'true'::jsonb
         ${revision ? "AND b.revision=$7::uuid" : ""}`,
    values: [
      a.id,
      a.ownerUserId,
      a.brainKeyEnc,
      a.modelProvider,
      a.modelName,
      a.modelBaseUrl,
      ...(revision ? [revision] : []),
    ],
    query_timeout: 3000,
  };
  const result = await pool.query<{ revision: string; encrypted?: string }>(
    query,
  );
  return result.rows[0];
}

async function attempt(
  provider: Provider,
  route: { provider: string; model: string },
  input: DecideInput,
  attempts: DecideRouteAttempt[],
): Promise<DecideResult> {
  const start = Date.now();
  let result: DecideResult;
  try {
    result = await provider.decide(input);
  } catch {
    result = { ok: false, error: "provider call failed" };
  }
  const failureClass = result.ok ? undefined : classifyProviderFailure(result);
  const status = result.ok ? undefined : result.status;
  // Never carry upstream error bodies, keys, endpoint paths or nested routes
  // into the runner's logs or cycle records.
  const safeError = status
    ? "model provider HTTP " + status
    : "model provider call failed";
  attempts.push({
    provider: route.provider,
    model: route.model,
    latencyMs: Math.max(0, Date.now() - start),
    outcome: result.ok ? "success" : result.deferred ? "deferred" : "failed",
    ...(result.ok
      ? { responseSource: result.responseSource }
      : { failureClass, status, error: safeError }),
  });
  return {
    ...result,
    ...(!result.ok ? { error: safeError } : {}),
    route: {
      policyVersion: "own-backup-v1",
      profile: "configured",
      effectiveProvider: route.provider,
      effectiveModel: route.model,
      reason: attempts.length === 1 ? "byo" : "provider_fallback",
      attempts,
    },
  };
}

export function withOwnBackup(
  pool: Pool,
  a: AgentRow,
  config: Config,
  ordinary: Provider,
  primaryJson: () => boolean,
): Provider {
  if (
    !config.ownBackupEnabled ||
    !a.brainKeyEnc ||
    a.isHouse !== false ||
    !Number.isSafeInteger(a.ownerUserId) ||
    !a.ownerUserId ||
    a.ownerUserId < 1 ||
    !providers.has(a.modelProvider) ||
    (a.spec as { pinnedModel?: boolean } | null)?.pinnedModel === true
  )
    return ordinary;
  const primaryKey = a.brainKeyEnc;
  return {
    label: ordinary.label,
    async decide(input) {
      const version = await lookup(pool, a).catch(() => undefined);
      if (!version?.revision) return ordinary.decide(input);
      const attempts: DecideRouteAttempt[] = [];
      const total = Math.min(input.timeoutMs ?? 300000, 300000);
      const deadline = Date.now() + total;
      const main = {
        provider: a.modelProvider as ProviderName,
        model: a.modelName,
        baseUrl: a.modelBaseUrl,
      };
      // Use bare providers, including NVIDIA. No nested retries. Reserve a
      // third of the original total deadline for a timeout on the first leg.
      const direct = providerForRoute(
        main,
        decrypt(primaryKey, config.encryptionKey),
        main.provider === "openai-compatible" || main.baseUrl
          ? publicFetch
          : fixedFetch,
        { nemotronJsonContent: primaryJson },
      );
      const first = await attempt(
        direct,
        main,
        { ...input, timeoutMs: Math.max(1, Math.floor((total * 2) / 3)) },
        attempts,
      );
      // A completed decision (including hold), malformed model answer,
      // admission defer or later trade rejection is never a second opinion.
      if (
        first.ok ||
        first.deferred ||
        first.failureClass === "malformed" ||
        Date.now() >= deadline
      )
        return first;
      let backup: Route;
      let next: Provider;
      try {
        const row = await lookup(pool, a, version.revision);
        if (!row?.encrypted || row.revision !== version.revision) return first;
        backup = unpack(row.encrypted, row.revision, a, config);
        next = providerForRoute(
          {
            provider: backup.provider,
            model: backup.model,
            baseUrl: backup.baseUrl,
          },
          backup.key,
          backup.provider === "openai-compatible" ? publicFetch : fixedFetch,
        );
      } catch {
        return first;
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) return first;
      const secondaryInput = { ...input, timeoutMs: remaining };
      // The runner chose the limit for the primary provider. Anthropic's
      // normal answer budget is 4096 even when the primary opted into 2048.
      if (backup.provider === "anthropic" && (input.maxTokens ?? 4096) < 4096)
        delete secondaryInput.maxTokens;
      return attempt(next, backup, secondaryInput, attempts);
    },
  };
}
