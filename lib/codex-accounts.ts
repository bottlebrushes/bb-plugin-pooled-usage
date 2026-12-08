import { fetchAccountResetCredits } from "./codex-reset-credits.ts";
export interface CodexAccountWindow {
  label: string;
  usedPercent: number;
  barPercent: number;
  resetsAt: string | null;
}

export interface CodexAccountSummary {
  id: string;
  label: string;
  email: string | null;
  enabled: boolean;
  priority: number;
  status: string;
  /** Account Pooler's reason for an `error` status. */
  error: string | null;
  utilization: number | null;
  resetAt: string | null;
  windows: CodexAccountWindow[];
  isPrimary: boolean;
  resetCredits?: number | null;
}

export interface CodexAccountsResult {
  accounts: CodexAccountSummary[];
  activeAccountId: string | null;
  routingEnabled: boolean;
}

export { computePooledCodexWindows } from "./sidebar-usage.ts";

interface RawLimitWindow {
  slot?: string;
  windowMinutes?: number;
  utilization?: number;
  resetAt?: number;
  status?: string;
}

interface RawAccount {
  id: string;
  provider: string;
  kind?: string;
  label?: string;
  email?: string | null;
  codexAccountId?: string;
  enabled: boolean;
  priority: number;
  status: string;
  error?: string | null;
  limitWindows?: RawLimitWindow[];
}

interface RpcEnvelope<T> {
  ok: boolean;
  result?: T;
  error?: { message?: string; code?: string };
}

function getServerUrl(overrideUrl?: string): string {
  if (overrideUrl && overrideUrl.trim().length > 0) {
    return overrideUrl.replace(/\/+$/, "");
  }
  return (process.env.BB_SERVER_URL ?? "http://127.0.0.1:38886").replace(/\/+$/, "");
}

export async function callAccountPoolRpc<T>(
  method: string,
  body: unknown,
  overrideUrl?: string,
): Promise<T> {
  const serverUrl = getServerUrl(overrideUrl);
  const response = await fetch(
    `${serverUrl}/api/v1/plugins/account-pool/rpc/${method}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  );

  const payload = (await response.json()) as RpcEnvelope<T>;
  if (!response.ok || !payload.ok || payload.result === undefined) {
    throw new Error(
      payload.error?.message ?? `Account pool operation '${method}' failed (${response.status}).`,
    );
  }
  return payload.result;
}

export async function fetchCodexAccounts(
  overrideUrl?: string,
): Promise<CodexAccountsResult> {
  try {
    const [rawAccounts, statusResult] = await Promise.all([
      callAccountPoolRpc<RawAccount[]>("account.list", null, overrideUrl),
      callAccountPoolRpc<{
        routing?: { codex?: boolean; claude?: boolean };
      }>("status.get", null, overrideUrl).catch(() => ({ routing: undefined })),
    ]);

    const codexAccounts = rawAccounts.filter(
      (account) => account.provider === "codex",
    );

    let activeAccountId: string | null = null;
    let lowestPriority = Number.POSITIVE_INFINITY;

    for (const acc of codexAccounts) {
      if (acc.enabled && acc.priority < lowestPriority) {
        lowestPriority = acc.priority;
        activeAccountId = acc.id;
      }
    }

    if (activeAccountId === null && codexAccounts.length > 0) {
      const firstEnabled = codexAccounts.find((acc) => acc.enabled);
      activeAccountId = firstEnabled ? firstEnabled.id : codexAccounts[0]!.id;
    }

    const accounts: CodexAccountSummary[] = await Promise.all(
      codexAccounts.map(async (acc) => {
        const windows: CodexAccountWindow[] = (acc.limitWindows ?? [])
          .filter(
            (w) =>
              (w.windowMinutes !== null &&
                w.windowMinutes !== undefined &&
                w.windowMinutes > 0) ||
              w.slot === "primary",
          )
          .map((w) => {
            const isWeekly = w.windowMinutes === 10080 || w.slot === "primary";
            const label = isWeekly
              ? "Weekly limit"
              : w.windowMinutes === 300
                ? "5-hour limit"
                : "Usage limit";
            const used =
              w.utilization !== undefined ? Math.round(w.utilization * 100) : 0;
            return {
              label,
              usedPercent: used,
              barPercent: Math.min(100, Math.max(0, used)),
              resetsAt:
                w.resetAt && w.resetAt > 0
                  ? new Date(w.resetAt).toISOString()
                  : null,
            };
          });

        const primaryWindow =
          acc.limitWindows?.find((w) => w.slot === "primary") ??
          acc.limitWindows?.[0];
        const utilization =
          primaryWindow?.utilization !== undefined
            ? Math.round(primaryWindow.utilization * 100)
            : null;
        const resetAt = primaryWindow?.resetAt
          ? new Date(primaryWindow.resetAt).toISOString()
          : null;

        const resetCredits = await fetchAccountResetCredits(
          acc.id,
          acc.codexAccountId,
        ).catch(() => null);

        return {
          id: acc.id,
          label: acc.label ?? acc.email ?? "Codex account",
          email: acc.email ?? null,
          enabled: acc.enabled,
          priority: acc.priority,
          status: acc.status,
          error: acc.error ?? null,
          utilization,
          resetAt,
          windows,
          isPrimary: acc.id === activeAccountId,
          resetCredits,
        };
      }),
    );

    return {
      accounts,
      activeAccountId,
      routingEnabled: statusResult.routing?.codex ?? true,
    };
  } catch (error) {
    return {
      accounts: [],
      activeAccountId: null,
      routingEnabled: false,
    };
  }
}

export async function switchCodexAccount(
  targetAccountId: string,
  overrideUrl?: string,
): Promise<{ success: boolean; activeAccountId: string }> {
  await callAccountPoolRpc(
    "routing.set",
    { provider: "codex", enabled: true },
    overrideUrl,
  ).catch(() => {});

  await callAccountPoolRpc(
    "account.enable",
    { id: targetAccountId },
    overrideUrl,
  );

  await callAccountPoolRpc(
    "account.setPriority",
    { accountId: targetAccountId, priority: 1 },
    overrideUrl,
  );

  const rawAccounts = await callAccountPoolRpc<RawAccount[]>(
    "account.list",
    null,
    overrideUrl,
  );
  const otherCodexAccounts = rawAccounts.filter(
    (acc) => acc.provider === "codex" && acc.id !== targetAccountId,
  );

  await Promise.all(
    otherCodexAccounts.map((acc) =>
      callAccountPoolRpc(
        "account.setPriority",
        { accountId: acc.id, priority: 100 },
        overrideUrl,
      ).catch(() => {}),
    ),
  );

  void callAccountPoolRpc(
    "account.refreshUsage",
    { accountId: targetAccountId },
    overrideUrl,
  ).catch(() => {});

  return { success: true, activeAccountId: targetAccountId };
}

export async function toggleCodexAccount(
  accountId: string,
  enabled: boolean,
  overrideUrl?: string,
): Promise<{ success: boolean }> {
  const method = enabled ? "account.enable" : "account.disable";
  await callAccountPoolRpc(method, { id: accountId }, overrideUrl);
  return { success: true };
}

export async function removeCodexAccount(
  accountId: string,
  overrideUrl?: string,
): Promise<{ success: boolean }> {
  await callAccountPoolRpc("account.remove", { id: accountId }, overrideUrl);
  return { success: true };
}

export async function importCodexAccount(
  overrideUrl?: string,
): Promise<{ success: boolean; accountId?: string; error?: string }> {
  try {
    const result = await callAccountPoolRpc<{ id: string }>(
      "account.add",
      {
        provider: "codex",
        source: { kind: "import" },
        label: null,
        priority: 100,
      },
      overrideUrl,
    );
    return { success: true, accountId: result.id };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Starts an in-place device-code re-login for an existing pooled Codex account. */
export async function startCodexLogin(
  accountId: string,
  overrideUrl?: string,
): Promise<{
  sessionId: string;
  userCode: string;
  verificationUri: string;
  intervalMs: number;
}> {
  const result = await callAccountPoolRpc<{
    sessionId: string;
    userCode: string;
    verificationUri: string;
    intervalMs: number;
  }>("codexLogin.start", { kind: "relogin", accountId }, overrideUrl);
  return {
    sessionId: result.sessionId,
    userCode: result.userCode,
    verificationUri: result.verificationUri,
    intervalMs: result.intervalMs,
  };
}

export async function pollCodexLogin(
  sessionId: string,
  overrideUrl?: string,
): Promise<{
  status: "pending" | "complete" | "failed";
  error?: string;
  accountId?: string;
}> {
  try {
    const result = await callAccountPoolRpc<
      | { status: "pending" }
      | { status: "complete"; account?: { id: string } }
      | { status: "error"; message: string }
    >("codexLogin.poll", { sessionId }, overrideUrl);

    if (result.status === "complete") {
      return {
        status: "complete",
        accountId: result.account?.id,
      };
    }
    if (result.status === "error") {
      return { status: "failed", error: result.message };
    }
    return { status: "pending" };
  } catch (err) {
    return {
      status: "failed",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
