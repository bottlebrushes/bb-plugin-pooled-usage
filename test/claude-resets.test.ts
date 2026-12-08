import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { availableClaudeResets, consumeClaudeReset } from "../lib/claude-resets.ts";

const now = Date.UTC(2026, 11, 8);
const grant = { id: "fable-reset", label: "Fable reset", resets_left: 1,
  starts_at: "2026-11-01T00:00:00Z", ends_at: "2027-03-09T07:59:00Z",
  paused: false, usable_now: true, gives_back_weekly: true };
const usage = (changes = {}) => ({ cedar_ember: {
  eligible: true, next_grant_id: grant.id, grants: [{ ...grant, ...changes }],
} });

test("only usable, unexpired grants are offered with their actual expiry", () => {
  assert.deepEqual(availableClaudeResets(usage(), now), [{
    id: grant.id, label: grant.label, kind: "fable", expiresAt: grant.ends_at,
  }]);
  for (const changes of [
    { resets_left: 0 }, { paused: true }, { usable_now: false },
    { ends_at: new Date(now).toISOString() }, { ends_at: "invalid" },
    { starts_at: new Date(now + 1).toISOString() },
  ]) assert.deepEqual(availableClaudeResets(usage(changes), now), []);
  assert.deepEqual(availableClaudeResets({ cedar_ember: null }, now), []);
  assert.deepEqual(availableClaudeResets({ cedar_ember: { ...usage().cedar_ember, eligible: false } }, now), []);
});

test("offers standard and Fable independently, using the first usable grant of each kind", () => {
  const standard = { ...grant, id: "full-reset", label: "Full reset", gives_back_weekly: false };
  const status = { cedar_ember: {
    eligible: true, next_grant_id: standard.id,
    grants: [{ ...grant, id: "spent", resets_left: 0 }, grant,
      { ...grant, id: "later-fable" }, standard],
  } };
  assert.deepEqual(availableClaudeResets(status, now).map((g) => [g.id, g.kind]), [
    [standard.id, "standard"], [grant.id, "fable"],
  ]);
  status.cedar_ember.grants[3] = { ...standard, usable_now: false };
  assert.deepEqual(availableClaudeResets(status, now).map((g) => g.id), [grant.id]);
});

test("consumption rechecks the grant, targets its organization, preserves request id, and refreshes the pool", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "claude-reset-test-"));
  const accountId = "4820b377-bbfc-4a72-a16b-0dc3c2cabecf";
  const orgId = "686f357d-9508-45b5-900c-d5fbab7af7a4";
  const requestId = "554d8867-fc64-489d-b7dd-52102b1d62df";
  const oldHome = process.env.BB_HOME;
  const oldFetch = globalThis.fetch;
  const calls: { url: string; body: unknown }[] = [];
  let currentUsage = usage({ starts_at: null, ends_at: null });
  let outcome = "reset";
  try {
    process.env.BB_HOME = home;
    const dir = path.join(home, "plugins/account-pool/secrets/accounts");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, `account-${accountId}.json`), JSON.stringify({ accessToken: "test-token", expiresAt: null }));
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
      let data: unknown;
      if (url.endsWith("account.list")) data = { ok: true, result: [{ id: accountId, provider: "claude", enabled: true }] };
      else if (url.includes("/api/oauth/usage?")) data = currentUsage;
      else if (url.endsWith("/api/oauth/profile")) data = { organization: { uuid: orgId } };
      else if (url.endsWith("/reset_rate_limits")) data = { result: outcome };
      else if (url.endsWith("account.refreshUsage")) data = { ok: true, result: {} };
      else throw new Error(`Unexpected request: ${url}`);
      return Response.json(data);
    };
    await consumeClaudeReset(accountId, grant.id, requestId);
    assert.deepEqual(calls.find((c) => c.url.endsWith("/reset_rate_limits")), {
      url: `https://api.anthropic.com/api/organizations/${orgId}/reset_rate_limits`,
      body: { program: "cedar_ember", grant_id: grant.id, request_id: requestId },
    });
    assert.ok(calls.at(-1)?.url.endsWith("account.refreshUsage"));
    calls.length = 0;
    currentUsage = usage({ starts_at: null, ends_at: null, resets_left: 0 });
    await assert.rejects(consumeClaudeReset(accountId, grant.id, requestId), /no longer available/);
    assert.ok(!calls.some((c) => c.url.endsWith("/reset_rate_limits")));
    currentUsage = usage({ starts_at: null, ends_at: null });
    outcome = "already_used";
    await assert.rejects(consumeClaudeReset(accountId, grant.id, requestId), /Reset not applied: already_used/);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldHome === undefined) delete process.env.BB_HOME;
    else process.env.BB_HOME = oldHome;
    await rm(home, { recursive: true, force: true });
  }
});
