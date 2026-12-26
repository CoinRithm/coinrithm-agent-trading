import { afterEach, describe, it, expect, vi } from "vitest";
import type { Pool } from "pg";
import { encrypt } from "./crypto.js";
import type { AgentRow } from "./db.js";
import { loadConfig } from "./config.js";
import { withOwnBackup } from "./ownBackup.js";
import { publicFetch } from "./publicEgress.js";

vi.mock("./publicEgress.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./publicEgress.js")>()),
  publicFetch: vi.fn(),
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
const key = Buffer.alloc(32, 5);
const revision = "09b2669f-58fd-4860-aef2-26259c85efc9";
const route = {
  provider: "nvidia",
  model: "owner/second",
  key: "mock-alternate",
  baseUrl: null,
};
const input = {
  system: "fixture",
  user: "fixture prompt",
  maxTokens: 1300,
  timeoutMs: 4000,
};
const response = (status = 200) =>
  new Response(
    JSON.stringify(
      status === 200
        ? {
            choices: [
              {
                message: { content: '{"decision":"skip","actions":[]}' },
                finish_reason: "stop",
              },
            ],
          }
        : { error: "mock-primary mock-alternate private diagnostics" },
    ),
    { status },
  );
function fixture(
  change: Partial<AgentRow> = {},
  enabled = true,
  changes: Record<string, unknown> = {},
) {
  const a = {
    id: 5,
    ownerUserId: 13,
    isHouse: false,
    brainKeyEnc: encrypt("mock-primary", key),
    modelName: "primary",
    modelProvider: "openai",
    modelBaseUrl: null,
    spec: {},
    ...change,
  } as AgentRow;
  const config = loadConfig({
    ENCRYPTION_KEY: key.toString("hex"),
    DATABASE_URL: "postgresql://localhost/unused",
    ...(enabled ? { AGENT_BYO_BACKUP_ENABLED: "true" } : {}),
  });
  const encrypted = encrypt(
    JSON.stringify({
      kind: "backup-v1",
      revision,
      agentId: 5,
      userId: 13,
      route,
      ...changes,
    }),
    key,
  );
  const query = vi.fn().mockResolvedValue({ rows: [{ revision, encrypted }] });
  const ordinary = {
    label: "ordinary",
    decide: vi.fn().mockResolvedValue({ ok: true, text: "unchanged" }),
  };
  const send = vi.fn();
  vi.stubGlobal("fetch", send);
  const provider = withOwnBackup(
    { query } as unknown as Pool,
    a,
    config,
    ordinary,
    () => false,
  );
  return {
    query,
    ordinary,
    send,
    run: (request = input) => provider.decide(request),
  };
}
describe("own model backup", () => {
  it.each([
    {},
    { isHouse: true },
    { brainKeyEnc: null },
    { ownerUserId: null },
    { spec: { pinnedModel: true } },
    { modelProvider: "mechanical" },
  ])("leaves disabled or excluded agents alone %j", async (change) => {
    const f = fixture(change, Object.keys(change).length > 0);
    expect(await f.run()).toEqual({ ok: true, text: "unchanged" });
    expect(f.query).not.toHaveBeenCalled();
    expect(f.send).not.toHaveBeenCalled();
  });
  it("keeps the existing direct behavior without enrollment or when backup storage is unavailable", async () => {
    const f = fixture();
    f.query
      .mockResolvedValueOnce({ rows: [] })
      .mockRejectedValueOnce(Error("offline"));
    await f.run();
    await f.run();
    expect(f.ordinary.decide).toHaveBeenCalledTimes(2);
    expect(f.send).not.toHaveBeenCalled();
  });
  it("takes a valid hold from the primary and never loads backup material", async () => {
    const f = fixture();
    f.send.mockResolvedValueOnce(response());
    expect(await f.run()).toMatchObject({
      ok: true,
      route: { reason: "byo", effectiveModel: "primary" },
    });
    expect(f.query).toHaveBeenCalledTimes(1);
    expect(f.query.mock.calls[0]![0].text).not.toContain("route_enc");
    expect(f.send).toHaveBeenCalledTimes(1);
  });
  it.each([401, 429, 503])(
    "uses only the second credential after HTTP %i and records both attempts",
    async (status) => {
      const f = fixture();
      f.send
        .mockResolvedValueOnce(response(status))
        .mockResolvedValueOnce(response());
      const result = await f.run();
      expect(result).toMatchObject({
        ok: true,
        route: {
          reason: "provider_fallback",
          effectiveProvider: "nvidia",
          effectiveModel: "owner/second",
          attempts: [
            { provider: "openai", outcome: "failed", status },
            { provider: "nvidia", outcome: "success" },
          ],
        },
      });
      expect(f.send).toHaveBeenCalledTimes(2);
      for (const [index, secret] of [
        "mock-primary",
        "mock-alternate",
      ].entries()) {
        const opts = f.send.mock.calls[index]![1];
        expect(new Headers(opts.headers).get("authorization")).toBe(
          "Bearer " + secret,
        );
        expect(opts.redirect).toBe("error");
        expect(JSON.parse(opts.body).messages.at(-1).content).toContain(
          "fixture prompt",
        );
      }
      expect(JSON.stringify(result)).not.toMatch(
        /mock-primary|mock-alternate|diagnostics/,
      );
      expect(f.query.mock.calls[1]![0].values.at(-1)).toBe(revision);
    },
  );
  it("uses only one fallback request even if NVIDIA responds with a retryable failure", async () => {
    const f = fixture();
    f.send
      .mockResolvedValueOnce(response(500))
      .mockResolvedValueOnce(response(503));
    const result = await f.run();
    expect(result.ok).toBe(false);
    expect(f.send).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(result)).not.toMatch(
      /mock-primary|mock-alternate|diagnostics/,
    );
  });
  it("does not fail over on an incomplete decision", async () => {
    const f = fixture();
    f.send.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [
            { message: { content: "partial" }, finish_reason: "length" },
          ],
        }),
      ),
    );
    await f.run();
    expect(f.send).toHaveBeenCalledTimes(1);
  });
  it("rechecks the active row and revision immediately before sending", async () => {
    const f = fixture();
    f.query
      .mockResolvedValueOnce({ rows: [{ revision }] })
      .mockResolvedValueOnce({ rows: [] });
    f.send.mockResolvedValueOnce(response(429));
    expect((await f.run()).ok).toBe(false);
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(f.query.mock.calls[1]![0].text).toContain("a.status='active'");
  });
  it.each([
    { userId: 8 },
    { agentId: 12 },
    { revision: "changed" },
    { kind: "wrong" },
    { route: { ...route, key: "" } },
    { route: { ...route, provider: "invalid" } },
  ])("rejects mismatched backup material %j", async (changes) => {
    const f = fixture({}, true, changes);
    f.send.mockResolvedValueOnce(response(404));
    expect((await f.run()).ok).toBe(false);
    expect(f.send).toHaveBeenCalledTimes(1);
  });
  it.each([
    [2048, 4096],
    [4096, 4096],
    [8192, 8192],
  ])(
    "respects the Anthropic floor after a primary limit of %i",
    async (maxTokens, expected) => {
      const f = fixture({}, true, {
        route: { ...route, provider: "anthropic" },
      });
      f.send.mockResolvedValueOnce(response(429)).mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            content: [{ text: '{"decision":"skip","actions":[]}' }],
          }),
        ),
      );
      expect((await f.run({ ...input, maxTokens })).ok).toBe(true);
      expect(JSON.parse(f.send.mock.calls[1]![1].body).max_tokens).toBe(
        expected,
      );
    },
  );
  it("dispatches custom endpoints only through the public egress adapter", async () => {
    const f = fixture({}, true, {
      route: {
        ...route,
        provider: "openai-compatible",
        baseUrl: "https://fixture.example/v1",
      },
    });
    f.send.mockRejectedValueOnce(Error("unreachable"));
    vi.mocked(publicFetch).mockResolvedValueOnce(response());
    expect((await f.run()).ok).toBe(true);
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(publicFetch).toHaveBeenCalledTimes(1);
  });
});
