import { callAccountPoolRpc } from "./codex-accounts.ts";
import { fetchClaudeResets } from "./claude-resets.ts";
import type { PoolAccountUsage, ProviderUsage, UsageWindow } from "./usage.ts";

interface RawFamilyBucket {
  utilization?: number | null;
  resetAt?: number | null;
  status?: string | null;
}

/** One Account Pooler quota window, e.g. the five-hour (300 min) or weekly (10080 min) limit. */
export interface RawLimitWindow {
  windowMinutes: number | null;
  utilization: number | null;
  resetAt: number | null;
  /** "rejected" once the provider refuses requests against this window. */
  status?: string | null;
}

export interface RawClaudePoolAccount {
  id: string;
  provider: string;
  label?: string | null;
  email?: string | null;
  enabled: boolean;
  priority: number;
  createdAt?: number;
  status: string;
  limitWindows?: readonly RawLimitWindow[] | null;
  familyWeekly?: Record<string, RawFamilyBucket | null> | null;
  /** Epoch ms until which the pool holds the account back after a rate limit. */
  heldUntil?: number | null;
  /** Epoch ms of the last quota observation; null when the account was never observed. */
  observedAt?: number | null;
  /** Why the pool stopped using the account, e.g. a rejected OAuth refresh token. */
  error?: string | null;
  resetGrants?: PoolAccountUsage["resetGrants"];
}

interface Sample {
  utilization: number | null | undefined;
  resetAt: number | null | undefined;
  status?: string | null;
}

const FIVE_HOUR_MINUTES = 300;
const WEEKLY_MINUTES = 7 * 24 * 60;

/** A stored observation whose reset time has passed describes a window that has since emptied. */
function current(sample: Sample | null | undefined, now: number): Sample {
  if (sample == null) return { utilization: null, resetAt: null };
  if (typeof sample.resetAt === "number" && sample.resetAt > 0 && sample.resetAt <= now) {
    return { utilization: 0, resetAt: null };
  }
  return sample;
}

/**
 * Claude accounts from the Account Pooler, or null when pooled Claude routing
 * is off (Claude Code then uses its own login, which bb already reports).
 * The pool re-reads Anthropic usage only every five minutes, so `refresh`
 * first asks it to re-read every enabled Claude account (e.g. right after a
 * limit reset); an account whose refresh fails keeps its listed observation.
 */
export async function fetchClaudePoolAccounts(
  overrideUrl?: string,
  refresh = false,
): Promise<RawClaudePoolAccount[] | null> {
  const [accounts, status] = await Promise.all([
    callAccountPoolRpc<RawClaudePoolAccount[]>("account.list", null, overrideUrl),
    callAccountPoolRpc<{ routing?: { claude?: boolean } }>("status.get", null, overrideUrl),
  ]);
  if (status.routing?.claude !== true) return null;
  const claude = accounts.filter((account) => account.provider === "claude");
  const withResets = await Promise.all(claude.map(async (account) => ({
    ...account,
    resetGrants: account.enabled ? await fetchClaudeResets(account.id).catch(() => []) : [],
  })));
  if (!refresh) return withResets;
  return await Promise.all(
    withResets.map(async (account) => {
      if (!account.enabled) return account;
      const refreshed = await callAccountPoolRpc<{ account: RawClaudePoolAccount | null }>(
        "account.refreshUsage",
        { accountId: account.id },
        overrideUrl,
      ).catch(() => null);
      return refreshed?.account ? { ...refreshed.account, resetGrants: account.resetGrants } : account;
    }),
  );
}

/** Starts an in-place re-login for an existing pooled Claude account (Account Pooler PKCE flow). */
export async function startClaudeRelogin(
  accountId: string,
  overrideUrl?: string,
): Promise<{ sessionId: string; authorizeUrl: string }> {
  return await callAccountPoolRpc<{ sessionId: string; authorizeUrl: string }>(
    "login.start",
    { kind: "relogin", accountId },
    overrideUrl,
  );
}

/** Finishes a Claude login with the code Anthropic shows after approval. */
export async function completeClaudeLogin(
  sessionId: string,
  code: string,
  overrideUrl?: string,
): Promise<{ success: boolean }> {
  await callAccountPoolRpc("login.complete", { sessionId, pasted: code }, overrideUrl);
  return { success: true };
}

function percent(utilization: number): number {
  return Math.round(utilization * 100);
}

function isoOrNull(epochMs: number | null | undefined): string | null {
  return typeof epochMs === "number" && epochMs > 0 ? new Date(epochMs).toISOString() : null;
}

/**
 * When an exhausted account can serve again: the latest reset among its
 * still-blocking windows, or the pool's hold if that ends later.
 */
function exhaustedUntil(account: RawClaudePoolAccount, now: number): number | null {
  const samples = [
    ...(account.limitWindows ?? []),
    ...Object.values(account.familyWeekly ?? {}),
  ].map((sample) => current(sample, now));
  const blockingResets = samples
    .filter((s) => s.status === "rejected" || (typeof s.utilization === "number" && s.utilization >= 1))
    .map((s) => s.resetAt)
    .filter((reset): reset is number => typeof reset === "number" && reset > now);
  const held = typeof account.heldUntil === "number" && account.heldUntil > now ? [account.heldUntil] : [];
  const candidates = [...blockingResets, ...held];
  return candidates.length > 0 ? Math.max(...candidates) : null;
}

/** Average utilization over accounts reporting one; the earliest reset frees pool capacity first. */
function pooledWindow(label: string, samples: readonly Sample[]): UsageWindow | null {
  const reported = samples.filter(
    (sample): sample is { utilization: number; resetAt: number | null | undefined } =>
      typeof sample.utilization === "number" && Number.isFinite(sample.utilization),
  );
  if (reported.length === 0) return null;
  const used = percent(
    reported.reduce((sum, sample) => sum + sample.utilization, 0) / reported.length,
  );
  const resets = reported
    .map((sample) => sample.resetAt)
    .filter((reset): reset is number => typeof reset === "number" && reset > 0)
    .sort((a, b) => a - b);
  return {
    label,
    usedPercent: used,
    barPercent: Math.min(100, Math.max(0, used)),
    resetsAt: isoOrNull(resets[0]),
    cost: null,
  };
}

/**
 * Whole-pool Claude Code usage. The five-hour window averages only the
 * accounts that can serve right now (ready or briefly held); the weekly and
 * model-family windows average every enabled account. Every account
 * (including disabled ones) is listed in pool order with its own usage.
 */
export function pooledClaudeUsage(
  accounts: readonly RawClaudePoolAccount[],
  now: number = Date.now(),
): ProviderUsage | null {
  const limits = new Map(
    accounts.map((account) => {
      // An observed account that reports no window has not used it yet
      // (Claude opens the five-hour window on the first request).
      const observed = typeof account.observedAt === "number" && account.observedAt > 0;
      const find = (minutes: number): Sample => {
        const window = account.limitWindows?.find((w) => w.windowMinutes === minutes);
        if (window == null && observed) return { utilization: 0, resetAt: null };
        return current(window, now);
      };
      return [account, { fiveHour: find(FIVE_HOUR_MINUTES), weekly: find(WEEKLY_MINUTES) }];
    }),
  );
  const enabled = accounts.filter((account) => account.enabled);
  if (enabled.length === 0) return null;

  const active = enabled.filter((a) => a.status === "ready" || a.status === "held");

  const windows: UsageWindow[] = [];
  const fiveHour = pooledWindow("5-hour limit", active.map((a) => limits.get(a)!.fiveHour));
  if (fiveHour !== null) windows.push(fiveHour);
  const weekly = pooledWindow("Weekly limit", enabled.map((a) => limits.get(a)!.weekly));
  if (weekly !== null) windows.push(weekly);

  const families = new Set(enabled.flatMap((a) => Object.keys(a.familyWeekly ?? {})));
  for (const family of families) {
    const window = pooledWindow(
      family.charAt(0).toUpperCase() + family.slice(1),
      enabled.map((a) => current(a.familyWeekly?.[family], now)),
    );
    if (window !== null) windows.push(window);
  }

  const poolAccounts: PoolAccountUsage[] = [...accounts]
    .sort((a, b) => a.priority - b.priority || (a.createdAt ?? 0) - (b.createdAt ?? 0))
    .map((account) => {
      const { fiveHour, weekly } = limits.get(account)!;
      return {
        id: account.id,
        label: account.email ?? account.label ?? "Claude account",
        enabled: account.enabled,
        status: account.status,
        error: account.error ?? null,
        resetGrants: account.resetGrants ?? [],
        fiveHourPercent: typeof fiveHour.utilization === "number" ? percent(fiveHour.utilization) : null,
        weeklyPercent: typeof weekly.utilization === "number" ? percent(weekly.utilization) : null,
        resetsAt: isoOrNull(
          account.status === "exhausted"
            ? (exhaustedUntil(account, now) ?? weekly.resetAt)
            : weekly.resetAt,
        ),
      };
    });

  return {
    id: "claudeCode",
    name: "Claude Code",
    status: "ok",
    accountEmail: null,
    planLabel: `Pooled (${enabled.length} ${enabled.length === 1 ? "account" : "accounts"})`,
    message: null,
    windows,
    poolAccounts,
  };
}
