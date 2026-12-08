import { access, constants, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface, type Interface } from "node:readline";
import { z } from "zod";

const APP_SERVER_TIMEOUT_MS = 15_000;
const candidatePaths = [
  path.join(
    homedir(),
    ".local",
    "lib",
    "node-v22.23.2",
    "lib",
    "node_modules",
    "@openai",
    "codex",
    "node_modules",
    "@openai",
    "codex-linux-x64",
    "vendor",
    "x86_64-unknown-linux-musl",
    "bin",
    "codex",
  ),
  path.join(homedir(), ".local", "bin", "codex"),
  "/usr/local/bin/codex",
  "/opt/homebrew/bin/codex",
  path.join(homedir(), ".cargo", "bin", "codex"),
  path.join(homedir(), "bin", "codex"),
  "/usr/bin/codex",
] as const;
export async function resolveCodexExecutable(): Promise<string> {
  const explicit = process.env.CODEX_BIN?.trim();
  if (explicit) {
    return explicit;
  }

  const pathCandidates = (process.env.PATH ?? "")
    .split(path.delimiter)
    .filter(Boolean)
    .map((directory) => path.join(directory, "codex"));

  const candidates = [
    ...candidatePaths,
    ...pathCandidates,
  ];
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Try the next PATH or fallback candidate.
    }
  }

  return "codex";
}
const resetCreditCountSchema = z.preprocess(
  (value) =>
    typeof value === "string" && /^\d+$/u.test(value) ? Number(value) : value,
  z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
);

const rateLimitResetCreditsSchema = z
  .object({
    availableCount: resetCreditCountSchema,
  })
  .passthrough();

const accountRateLimitsResponseSchema = z
  .object({
    rateLimitResetCredits: rateLimitResetCreditsSchema.nullable().optional(),
  })
  .passthrough();

const consumeResponseSchema = z
  .object({
    outcome: z.enum([
      "reset",
      "nothingToReset",
      "noCredit",
      "alreadyRedeemed",
    ]),
  })
  .passthrough();

interface JsonRpcError {
  message?: unknown;
}

interface JsonRpcMessage {
  id?: unknown;
  result?: unknown;
  error?: JsonRpcError;
}

function parseJsonRpcMessage(line: string): JsonRpcMessage | null {
  try {
    const value: unknown = JSON.parse(line);
    if (value === null || typeof value !== "object") return null;
    return value as JsonRpcMessage;
  } catch {
    return null;
  }
}

function rpcError(message: JsonRpcMessage, fallback: string): Error {
  const detail = message.error?.message;
  return new Error(
    typeof detail === "string" && detail.trim().length > 0
      ? detail.trim()
      : fallback,
  );
}

function terminate(child: ChildProcessWithoutNullStreams): void {
  if (child.exitCode !== null) return;
  child.kill("SIGTERM");
  const forceKill = setTimeout(() => {
    if (child.exitCode === null) child.kill("SIGKILL");
  }, 250);
  forceKill.unref();
}

export async function runCodexAppServerRequest(
  method: string,
  params?: unknown,
): Promise<unknown> {
  const executable = await resolveCodexExecutable();
  return new Promise((resolve, reject) => {
    let child: ChildProcessWithoutNullStreams | null = null;
    let reader: Interface | null = null;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let settled = false;
    let requestSent = false;

    const finish = (error: Error | null, result?: unknown): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reader?.close();
      if (child !== null) terminate(child);
      if (error !== null) {
        reject(error);
      } else {
        resolve(result);
      }
    };

    const send = (message: Record<string, unknown>): void => {
      if (settled || child === null) return;
      child.stdin.write(`${JSON.stringify(message)}\n`, (error) => {
        if (error !== undefined && error !== null) finish(error);
      });
    };

    const binDir = path.dirname(executable);
    const node22Bin = path.join(homedir(), ".local", "lib", "node-v22.23.2", "bin");
    const localBin = path.join(homedir(), ".local", "bin");
    const currentPath = process.env.PATH ?? "";
    const pathAdditions = [binDir, node22Bin, localBin].filter(
      (dir) => !currentPath.includes(dir),
    );
    const enrichedPath = pathAdditions.length > 0
      ? `${pathAdditions.join(path.delimiter)}${path.delimiter}${currentPath}`
      : currentPath;
    const envToPass = { ...process.env, PATH: enrichedPath };
    try {
      child = spawn(executable, ["app-server"], {
        stdio: ["pipe", "pipe", "pipe"],
        env: envToPass,
      });
    } catch (error) {
      finish(error instanceof Error ? error : new Error(String(error)));
      return;
    }

    timeout = setTimeout(() => {
      finish(new Error("Codex app-server timed out."));
    }, APP_SERVER_TIMEOUT_MS);
    timeout.unref();
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.once("error", (error) => finish(error));
    child.once("close", (code, signal) => {
      if (settled) return;
      const reason = signal === null ? `exit code ${code ?? "unknown"}` : signal;
      const detail = stderr.trim();
      finish(new Error(`Codex app-server exited before responding (${reason})${detail ? `: ${detail}` : ""}.`));
    });
    reader = createInterface({ input: child.stdout });
    reader.on("line", (line) => {
      const message = parseJsonRpcMessage(line);
      if (message === null || message.id === undefined) return;

      if (message.id === 1) {
        if (message.error !== undefined) {
          finish(rpcError(message, "Codex app-server initialization failed."));
          return;
        }
        if (requestSent) return;
        requestSent = true;
        send({ method: "initialized" });
        send({
          id: 2,
          method,
          ...(params === undefined ? {} : { params }),
        });
        return;
      }

      if (message.id !== 2) return;
      if (message.error !== undefined) {
        finish(rpcError(message, `Codex app-server request failed: ${method}.`));
        return;
      }
      if (!Object.prototype.hasOwnProperty.call(message, "result")) {
        finish(new Error(`Codex app-server returned no result for ${method}.`));
        return;
      }
      finish(null, message.result);
    });

    send({
      id: 1,
      method: "initialize",
      params: {
        clientInfo: {
          name: "bb-usage-tracker",
          title: "Usage Tracker",
          version: "0.1.6",
        },
        capabilities: {
          experimentalApi: true,
          requestAttestation: false,
        },
      },
    });
  });
}

export function normalizeCodexResetCreditsResponse(
  result: unknown,
): number | null {
  if (result === null || typeof result !== "object") return null;
  const root =
    "result" in result &&
    result.result !== null &&
    typeof result.result === "object"
      ? (result as { result: unknown }).result
      : result;
  const parsed = accountRateLimitsResponseSchema.safeParse(root);
  if (
    parsed.success &&
    parsed.data.rateLimitResetCredits?.availableCount !== undefined &&
    parsed.data.rateLimitResetCredits?.availableCount !== null
  ) {
    return parsed.data.rateLimitResetCredits.availableCount;
  }
  const asAny = root as Record<string, unknown>;
  const direct = asAny?.rateLimitResetCredits;
  if (direct !== null && typeof direct === "object") {
    const count = (direct as Record<string, unknown>).availableCount;
    if (
      typeof count === "number" &&
      Number.isSafeInteger(count) &&
      count >= 0
    ) {
      return count;
    }
    if (typeof count === "string" && /^\d+$/u.test(count)) {
      return Number(count);
    }
  }
  return null;
}
export async function readCodexResetCredits(): Promise<number | null> {
  const result = await runCodexAppServerRequest("account/rateLimits/read");
  const count = normalizeCodexResetCreditsResponse(result);
  return count;
}

export type CodexResetConsumptionOutcome =
  | "reset"
  | "nothingToReset"
  | "noCredit"
  | "alreadyRedeemed";

export async function consumeCodexRateLimitResetCredit(
  idempotencyKey: string,
): Promise<CodexResetConsumptionOutcome> {
  const result = await runCodexAppServerRequest(
    "account/rateLimitResetCredit/consume",
    { idempotencyKey },
  );
  return consumeResponseSchema.parse(result).outcome;
}

const resetCreditsCache = new Map<
  string,
  { count: number | null; expiresAt: number }
>();
const RESET_CREDITS_CACHE_TTL_MS = 60_000;

export function clearAccountResetCreditsCache(accountId?: string): void {
  if (accountId) {
    resetCreditsCache.delete(accountId);
  } else {
    resetCreditsCache.clear();
  }
}
function extractCodexAccountId(accessToken: string): string | undefined {
  try {
    const parts = accessToken.split(".");
    if (parts.length < 2) return undefined;
    const decoded = JSON.parse(
      Buffer.from(parts[1], "base64").toString(),
    ) as { "https://api.openai.com/auth"?: { chatgpt_account_id?: string } };
    return decoded?.["https://api.openai.com/auth"]?.chatgpt_account_id;
  } catch {
    return undefined;
  }
}


export async function fetchAccountResetCredits(
  accountId: string,
  codexAccountId?: string,
): Promise<number | null> {
  const cached = resetCreditsCache.get(accountId);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.count;
  }

  try {
    const bbHome = process.env.BB_HOME || path.join(homedir(), ".bb");
    const secretPath = path.join(
      bbHome,
      "plugins/account-pool/secrets/accounts",
      `account-${accountId}.json`,
    );
    const content = await readFile(secretPath, "utf8").catch(() => null);
    if (!content) return null;
    const secret = JSON.parse(content) as {
      accessToken?: string;
      refreshToken?: string;
      expiresAt?: number | null;
    };
    if (!secret || typeof secret !== "object" || !secret.accessToken) {
      return null;
    }

    if (
      secret.refreshToken &&
      secret.expiresAt &&
      Date.now() >= secret.expiresAt - 60_000
    ) {
      try {
        const refreshRes = await fetch("https://auth.openai.com/oauth/token", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify({
            client_id: "app_EMoamEEZ73f0CkXaXp7hrann",
            grant_type: "refresh_token",
            refresh_token: secret.refreshToken,
          }),
          signal: AbortSignal.timeout(10_000),
        });
        if (refreshRes.ok) {
          const refreshed = (await refreshRes.json()) as {
            access_token?: string;
            refresh_token?: string;
            expires_in?: number;
          };
          if (refreshed.access_token) {
            secret.accessToken = refreshed.access_token;
            if (refreshed.refresh_token) {
              secret.refreshToken = refreshed.refresh_token;
            }
            secret.expiresAt =
              Date.now() + (refreshed.expires_in ?? 3600) * 1000;
            await writeFile(secretPath, JSON.stringify(secret, null, 2), {
              mode: 0o600,
            }).catch(() => {});
          }
        }
      } catch {
        // Fall through with current token
      }
    }

    const headers: Record<string, string> = {
      authorization: `Bearer ${secret.accessToken}`,
      originator: "bb",
      accept: "application/json",
    };
    const effectiveAccountId =
      codexAccountId || extractCodexAccountId(secret.accessToken);
    if (effectiveAccountId) {
      headers["chatgpt-account-id"] = effectiveAccountId;
    }

    const res = await fetch(
      "https://chatgpt.com/backend-api/wham/rate-limit-reset-credits",
      {
        headers,
        signal: AbortSignal.timeout(10_000),
      },
    );

    if (res.ok) {
      const data = (await res.json()) as { available_count?: unknown };
      if (typeof data.available_count === "number") {
        resetCreditsCache.set(accountId, {
          count: data.available_count,
          expiresAt: Date.now() + RESET_CREDITS_CACHE_TTL_MS,
        });
        return data.available_count;
      }
    }

    const usageRes = await fetch(
      "https://chatgpt.com/backend-api/wham/usage",
      {
        headers,
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (usageRes.ok) {
      const usageData = (await usageRes.json()) as {
        rate_limit_reset_credits?: { available_count?: unknown };
      };
      const count = usageData.rate_limit_reset_credits?.available_count;
      if (typeof count === "number") {
        resetCreditsCache.set(accountId, {
          count,
          expiresAt: Date.now() + RESET_CREDITS_CACHE_TTL_MS,
        });
        return count;
      }
    }
  } catch {
    if (cached) return cached.count;
  }

  return null;
}

export async function consumeAccountRateLimitResetCredit(
  accountId: string,
  codexAccountId: string | undefined,
  idempotencyKey: string,
): Promise<CodexResetConsumptionOutcome> {
  try {
    const bbHome = process.env.BB_HOME || path.join(homedir(), ".bb");
    const secretPath = path.join(
      bbHome,
      "plugins/account-pool/secrets/accounts",
      `account-${accountId}.json`,
    );
    const content = await readFile(secretPath, "utf8").catch(() => null);
    if (!content) return "noCredit";
    const secret = JSON.parse(content) as { accessToken?: string };
    if (!secret || !secret.accessToken) return "noCredit";

    const headers: Record<string, string> = {
      authorization: `Bearer ${secret.accessToken}`,
      originator: "bb",
      "content-type": "application/json",
      accept: "application/json",
    };
    const effectiveAccountId =
      codexAccountId || extractCodexAccountId(secret.accessToken);
    if (effectiveAccountId) {
      headers["chatgpt-account-id"] = effectiveAccountId;
    }

    const res = await fetch(
      "https://chatgpt.com/backend-api/wham/rate-limit-reset-credits/consume",
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          redeem_request_id: idempotencyKey,
          idempotency_key: idempotencyKey,
        }),
        signal: AbortSignal.timeout(15_000),
      },
    );

    clearAccountResetCreditsCache(accountId);

    if (res.ok) {
      return "reset";
    }
    const data = (await res.json().catch(() => null)) as {
      code?: string;
      error?: { code?: string; message?: string };
    } | null;
    if (res.status === 400 || res.status === 422) {
      if (data?.code === "already_redeemed" || data?.error?.code === "already_redeemed") {
        return "alreadyRedeemed";
      }
      return "nothingToReset";
    }
    if (res.status === 404 || res.status === 403) return "noCredit";
    if (res.status === 409) return "alreadyRedeemed";
  } catch {
    // Fall back to noCredit on network/server failure
  }
  return "noCredit";
}

