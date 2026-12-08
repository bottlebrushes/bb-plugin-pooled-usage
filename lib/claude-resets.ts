import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { z } from "zod";
import { callAccountPoolRpc } from "./codex-accounts.ts";
import type { ClaudeResetGrant } from "./usage.ts";

const grantSchema = z.object({
  id: z.string().regex(/^[a-z0-9_-]{1,40}$/),
  label: z.string(),
  resets_left: z.number().int().nonnegative(),
  starts_at: z.string().datetime({ offset: true }).nullable(),
  ends_at: z.string().datetime({ offset: true }).nullable(),
  paused: z.boolean(),
  usable_now: z.boolean(),
  gives_back_weekly: z.boolean(),
});
const usageSchema = z.object({
  cedar_ember: z.object({
    eligible: z.boolean(),
    grants: z.array(z.unknown()),
  }).nullable().optional(),
});

export function availableClaudeResets(value: unknown, now = Date.now()): ClaudeResetGrant[] {
  const status = usageSchema.safeParse(value).data?.cedar_ember;
  if (!status?.eligible) return [];
  const grants: ClaudeResetGrant[] = [];
  for (const raw of status.grants) {
    const grant = grantSchema.safeParse(raw).data;
    if (!grant || grant.resets_left <= 0 || grant.paused || !grant.usable_now ||
        (grant.starts_at !== null && Date.parse(grant.starts_at) > now) ||
        (grant.ends_at !== null && Date.parse(grant.ends_at) <= now)) continue;
    // Anthropic identifies Fable give-back grants separately from ordinary resets.
    const kind = grant.gives_back_weekly ? "fable" : "standard";
    if (grants.some((g) => g.kind === kind)) continue;
    grants.push({ id: grant.id, label: grant.label, kind, expiresAt: grant.ends_at });
  }
  return grants.sort((a, b) => Number(a.kind === "fable") - Number(b.kind === "fable"));
}

async function headersFor(accountId: string): Promise<Record<string, string>> {
  z.string().uuid().parse(accountId);
  const secretPath = path.join(process.env.BB_HOME || path.join(homedir(), ".bb"),
    "plugins/account-pool/secrets/accounts", `account-${accountId}.json`);
  const read = async () => z.object({ accessToken: z.string().min(1), expiresAt: z.number().nullable() })
    .parse(JSON.parse(await readFile(secretPath, "utf8")));
  let secret = await read();
  if (secret.expiresAt !== null && secret.expiresAt <= Date.now() + 60_000) {
    // The pool owns token rotation; never race it by refreshing/writing secrets here.
    await callAccountPoolRpc("account.refreshUsage", { accountId });
    secret = await read();
  }
  return { authorization: `Bearer ${secret.accessToken}`, "anthropic-beta": "oauth-2025-04-20",
    "user-agent": "claude-cli/2.1.328 (external, cli)", "content-type": "application/json" };
}

async function request(endpoint: string, headers: Record<string, string>, body?: unknown): Promise<unknown> {
  const response = await fetch(`https://api.anthropic.com${endpoint}`, {
    method: body === undefined ? "GET" : "POST", headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) throw new Error(`Claude reset request failed (${response.status}).`);
  return await response.json();
}

export async function fetchClaudeResets(accountId: string): Promise<ClaudeResetGrant[]> {
  return availableClaudeResets(await request("/api/oauth/usage?cedar_ember=1&skip_spend=1", await headersFor(accountId)));
}

const pending = new Set<string>();
export async function consumeClaudeReset(accountId: string, grantId: string, requestId: string): Promise<void> {
  if (pending.has(accountId)) throw new Error("A reset is already in progress for this account.");
  pending.add(accountId);
  try {
    const accounts = await callAccountPoolRpc<{ id: string; provider: string; enabled: boolean }[]>("account.list", null);
    if (!accounts.some((a) => a.id === accountId && a.provider === "claude" && a.enabled)) {
      throw new Error("Claude account is unavailable.");
    }
    const headers = await headersFor(accountId);
    const grants = availableClaudeResets(await request("/api/oauth/usage?cedar_ember=1&skip_spend=1", headers));
    if (!grants.some((grant) => grant.id === grantId)) throw new Error("This reset is no longer available. Refresh usage.");
    const profile = z.object({ organization: z.object({ uuid: z.string().uuid() }) })
      .parse(await request("/api/oauth/profile", headers));
    const result = z.object({ result: z.string() }).parse(await request(
      `/api/organizations/${profile.organization.uuid}/reset_rate_limits`, headers,
      { program: "cedar_ember", grant_id: grantId, request_id: requestId },
    ));
    if (result.result !== "reset") throw new Error(`Reset not applied: ${result.result}. Refresh usage before trying again.`);
    await callAccountPoolRpc("account.refreshUsage", { accountId }).catch(() => null);
  } finally {
    pending.delete(accountId);
  }
}
