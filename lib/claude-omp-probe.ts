import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { clampPercent, type ProviderUsage, type UsageWindow } from "./usage.ts";

/**
 * Claude subscription usage read from the omp (oh-my-pi) login on this bb
 * server host. bb's built-in probe only reads Claude Code's own credential
 * store; this covers subscriptions signed in through omp instead.
 *
 * The access token is only read, never refreshed: omp owns the rotating
 * refresh token and refreshes it on its own requests.
 */

export const OMP_AGENT_DB = path.join(homedir(), ".omp", "agent", "agent.db");
const USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
const PROFILE_URL = "https://api.anthropic.com/api/oauth/profile";
const OAUTH_BETA = "oauth-2025-04-20";
const REQUEST_TIMEOUT_MS = 15_000;
const CACHE_TTL_MS = 60_000;
const NAME = "Claude Code";

export interface OmpAnthropicCredential {
  access: string;
  expires: number | null;
  email: string | null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function unavailable(
  status: "unauthenticated" | "expired" | "error",
  message: string,
  accountEmail: string | null = null,
): ProviderUsage {
  return {
    id: "claudeCode",
    name: NAME,
    status,
    accountEmail,
    planLabel: null,
    message,
    windows: [],
  };
}

/** Newest enabled Anthropic OAuth credential in omp's store, or null when omp has none. */
export function readOmpAnthropicCredential(
  dbPath = OMP_AGENT_DB,
): OmpAnthropicCredential | null {
  if (!existsSync(dbPath)) return null;
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const row = db
      .prepare(
        `SELECT data FROM auth_credentials
         WHERE provider = 'anthropic' AND credential_type = 'oauth' AND disabled_cause IS NULL
         ORDER BY updated_at DESC LIMIT 1`,
      )
      .get() as { data?: unknown } | undefined;
    if (typeof row?.data !== "string") return null;
    const data = asRecord(JSON.parse(row.data));
    if (data === null || typeof data.access !== "string" || data.access === "") return null;
    return {
      access: data.access,
      expires: typeof data.expires === "number" ? data.expires : null,
      email: typeof data.email === "string" ? data.email : null,
    };
  } finally {
    db.close();
  }
}

function resetIso(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function usageWindow(value: unknown, label: string): UsageWindow | null {
  const record = asRecord(value);
  const utilization = record?.utilization;
  if (typeof utilization !== "number" || !Number.isFinite(utilization)) return null;
  return {
    label,
    usedPercent: utilization,
    barPercent: clampPercent(utilization),
    resetsAt: resetIso(record?.resets_at),
    cost: null,
  };
}

function scopedWeeklyWindows(limits: unknown): UsageWindow[] {
  if (!Array.isArray(limits)) return [];
  const seen = new Set<string>();
  const windows: UsageWindow[] = [];
  for (const entry of limits) {
    const record = asRecord(entry);
    const model = asRecord(asRecord(record?.scope)?.model);
    const label = model?.display_name;
    const percent = record?.percent;
    if (
      record?.kind !== "weekly_scoped" ||
      typeof label !== "string" ||
      typeof percent !== "number" ||
      !Number.isFinite(percent) ||
      seen.has(label.toLowerCase())
    ) {
      continue;
    }
    seen.add(label.toLowerCase());
    windows.push({
      label,
      usedPercent: percent,
      barPercent: clampPercent(percent),
      resetsAt: resetIso(record.resets_at),
      cost: null,
    });
  }
  return windows;
}

function planLabel(profile: unknown): string | null {
  const organization = asRecord(asRecord(profile)?.organization);
  const tier = organization?.rate_limit_tier;
  const multiplier = typeof tier === "string" ? tier.match(/max_(\d+)x/u)?.[1] : undefined;
  if (multiplier !== undefined) return `Max (${multiplier}x)`;
  switch (organization?.organization_type) {
    case "claude_max":
      return "Max";
    case "claude_pro":
      return "Pro";
    default:
      return null;
  }
}

/** Map `/api/oauth/usage` (+ optional `/api/oauth/profile`) to the sidebar provider shape. */
export function normalizeClaudeOAuthUsage(
  usage: unknown,
  profile: unknown,
  fallbackEmail: string | null,
): ProviderUsage {
  const record = asRecord(usage);
  if (record === null) {
    return unavailable("error", "Claude usage response was malformed.", fallbackEmail);
  }
  const profileEmail = asRecord(asRecord(profile)?.account)?.email;
  const windows = [
    usageWindow(record.five_hour, "Current session"),
    usageWindow(record.seven_day, "Weekly limit"),
    ...scopedWeeklyWindows(record.limits),
  ].filter((window): window is UsageWindow => window !== null);
  return {
    id: "claudeCode",
    name: NAME,
    status: "ok",
    accountEmail: typeof profileEmail === "string" ? profileEmail : fallbackEmail,
    planLabel: planLabel(profile),
    message: null,
    windows,
  };
}

class HttpStatusError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`HTTP ${status}`);
    this.status = status;
  }
}

async function getJson(url: string, token: string): Promise<unknown> {
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, "anthropic-beta": OAUTH_BETA },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new HttpStatusError(response.status);
  return await response.json();
}

async function loadOmpClaudeUsage(now: number): Promise<ProviderUsage> {
  let credential: OmpAnthropicCredential | null;
  try {
    credential = readOmpAnthropicCredential();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return unavailable("error", `Unable to read the omp Claude login: ${message}`);
  }
  if (credential === null) {
    return unavailable(
      "unauthenticated",
      "No Claude login found. Sign in with `claude` or omp's /login on this host.",
    );
  }
  const expiredMessage =
    "The omp Claude token has expired. Send any Claude request through omp to refresh it.";
  if (credential.expires !== null && now >= credential.expires) {
    return unavailable("expired", expiredMessage, credential.email);
  }
  try {
    const [usage, profile] = await Promise.all([
      getJson(USAGE_URL, credential.access),
      getJson(PROFILE_URL, credential.access).catch(() => null),
    ]);
    return normalizeClaudeOAuthUsage(usage, profile, credential.email);
  } catch (error) {
    if (error instanceof HttpStatusError && error.status === 401) {
      return unavailable("expired", expiredMessage, credential.email);
    }
    const message = error instanceof Error ? error.message : String(error);
    return unavailable("error", `Unable to load Claude usage: ${message}`, credential.email);
  }
}

let cached: { usage: ProviderUsage; loadedAt: number } | null = null;
let inFlight: Promise<ProviderUsage> | null = null;

/** Claude usage from the omp login, cached for a minute to stay under the endpoint's rate limit. */
export async function getOmpClaudeUsage(now = Date.now()): Promise<ProviderUsage> {
  if (cached !== null && now - cached.loadedAt < CACHE_TTL_MS) return cached.usage;
  inFlight ??= loadOmpClaudeUsage(now)
    .then((usage) => {
      cached = { usage, loadedAt: now };
      return usage;
    })
    .finally(() => {
      inFlight = null;
    });
  return await inFlight;
}
