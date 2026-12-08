import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { consumeClaudeReset } from "./lib/claude-resets.ts";
import {
  consumeAccountRateLimitResetCredit,
  consumeCodexRateLimitResetCredit,
  readCodexResetCredits,
} from "./lib/codex-reset-credits.ts";
import { loadUsageSnapshot } from "./lib/load-usage.ts";
import { getCachedAntigravityUsage, getOrRefreshAntigravityUsage } from "./lib/antigravity-probe.ts";
import { getOmpClaudeUsage } from "./lib/claude-omp-probe.ts";
import {
  completeClaudeLogin,
  fetchClaudePoolAccounts,
  pooledClaudeUsage,
  startClaudeRelogin,
} from "./lib/claude-pool.ts";
import {
  createResetActionGate,
  type ResetPrepareResult,
} from "./lib/reset-action-gate.ts";
import {
  PROVIDER_IDS,
  withCodexResetCredits,
} from "./lib/usage.ts";
import {
  COMPACT_LIMIT_OPTIONS,
  enabledSidebarProviderIds,
  normalizeCompactLimitOption,
  SIDEBAR_PROVIDER_IDS,
} from "./lib/preferences.ts";
import {
  computePooledCodexWindows,
  fetchCodexAccounts,
  importCodexAccount,
  pollCodexLogin,
  removeCodexAccount,
  startCodexLogin,
  switchCodexAccount,
  toggleCodexAccount,
} from "./lib/codex-accounts.ts";

const costSchema = z
  .object({
    usedUsdCents: z.number().finite(),
    limitUsdCents: z.number().finite(),
  })
  .strict();

const resetCreditsSchema = z
  .object({
    availableCount: z
      .number()
      .int()
      .min(0)
      .max(Number.MAX_SAFE_INTEGER),
  })
  .strict();

const usageWindowSchema = z
  .object({
    label: z.string(),
    usedPercent: z.number().finite(),
    barPercent: z.number().finite().min(0).max(100),
    resetsAt: z.string().nullable(),
    cost: costSchema.nullable(),
  })
  .strict();

const providerSchema = z
  .object({
    id: z.enum(PROVIDER_IDS),
    name: z.string(),
    status: z.enum([
      "ok",
      "not_installed",
      "unauthenticated",
      "expired",
      "error",
    ]),
    accountEmail: z.string().nullable(),
    planLabel: z.string().nullable(),
    message: z.string().nullable(),
    windows: z.array(usageWindowSchema),
    resetCredits: resetCreditsSchema.nullable().optional(),
    poolAccounts: z
      .array(
        z
          .object({
            id: z.string(),
            label: z.string(),
            enabled: z.boolean(),
            status: z.string(),
            error: z.string().nullable(),
            fiveHourPercent: z.number().finite().nullable(),
            weeklyPercent: z.number().finite().nullable(),
            resetsAt: z.string().nullable(),
            resetGrants: z.array(z.object({
              id: z.string(),
              label: z.string(),
              kind: z.enum(["standard", "fable"]),
              expiresAt: z.string().nullable(),
            })).optional(),
          })
          .strict(),
      )
      .optional(),
  })
  .strict();

const resetPrepareResultSchema: z.ZodType<ResetPrepareResult> = z.union([
  z
    .object({
      outcome: z.literal("ready"),
      confirmationToken: z.string().min(1),
      expiresAtMs: z.number().int().nonnegative(),
      availableCount: z.number().int().positive(),
    })
    .strict(),
  z
    .object({
      outcome: z.enum(["unavailable", "no-credit"]),
      message: z.string().min(1),
    })
    .strict(),
]);

const resetConsumptionOutcomeSchema = z.enum([
  "reset",
  "nothingToReset",
  "noCredit",
  "alreadyRedeemed",
  "confirmation-invalid",
  "confirmation-expired",
]);

const codexAccountWindowSchema = z
  .object({
    label: z.string(),
    usedPercent: z.number(),
    barPercent: z.number(),
    resetsAt: z.string().nullable(),
  })
  .strict();

const codexAccountSchema = z
  .object({
    id: z.string(),
    label: z.string(),
    email: z.string().nullable(),
    enabled: z.boolean(),
    priority: z.number(),
    status: z.string(),
    error: z.string().nullable(),
    utilization: z.number().nullable(),
    resetAt: z.string().nullable(),
    windows: z.array(codexAccountWindowSchema),
    isPrimary: z.boolean(),
    resetCredits: z.number().nullable().optional(),
  })
  .strict();

export const usageRpcContract = defineRpcContract({
  consumeClaudeReset: {
    input: z.object({
      accountId: z.string().uuid(),
      grantId: z.string().regex(/^[a-z0-9_-]{1,40}$/),
      requestId: z.string().uuid(),
    }).strict(),
    output: z.object({ success: z.boolean() }).strict(),
  },
  getPreferences: {
    input: z.null(),
    output: z
      .object({
        enabledProviderIds: z.array(z.enum(SIDEBAR_PROVIDER_IDS)),
        compactLimit: z.enum(COMPACT_LIMIT_OPTIONS),
      })
      .strict(),
  },
  getUsage: {
    input: z
      .object({
        threadId: z.string().trim().min(1).nullable(),
        /** Ask the Account Pooler to re-read pooled Claude usage before reporting it. */
        refresh: z.boolean().optional(),
      })
      .strict(),
    output: z
      .object({
        fetchedAt: z.string(),
        host: z
          .object({
            id: z.string().nullable(),
            name: z.string().nullable(),
          })
          .strict(),
        providers: z.array(providerSchema),
      })
      .strict(),
  },
  prepareReset: {
    input: z.object({ accountId: z.string().optional() }).nullish(),
    output: resetPrepareResultSchema,
  },
  consumeReset: {
    input: z
      .object({
        confirmationToken: z.string().trim().min(1).max(128),
      })
      .strict(),
    output: z
      .object({ outcome: resetConsumptionOutcomeSchema })
      .strict(),
  },
  getCodexAccounts: {
    input: z.null(),
    output: z
      .object({
        accounts: z.array(codexAccountSchema),
        activeAccountId: z.string().nullable(),
        routingEnabled: z.boolean(),
      })
      .strict(),
  },
  switchCodexAccount: {
    input: z.object({ accountId: z.string().trim().min(1) }).strict(),
    output: z.object({ success: z.boolean(), activeAccountId: z.string() }).strict(),
  },
  toggleCodexAccount: {
    input: z
      .object({
        accountId: z.string().trim().min(1),
        enabled: z.boolean(),
      })
      .strict(),
    output: z.object({ success: z.boolean() }).strict(),
  },
  removeCodexAccount: {
    input: z.object({ accountId: z.string().trim().min(1) }).strict(),
    output: z.object({ success: z.boolean() }).strict(),
  },
  importCodexAccount: {
    input: z.null(),
    output: z
      .object({
        success: z.boolean(),
        accountId: z.string().optional(),
        error: z.string().optional(),
      })
      .strict(),
  },
  startCodexLogin: {
    input: z.object({ accountId: z.string().trim().min(1) }).strict(),
    output: z
      .object({
        sessionId: z.string(),
        userCode: z.string(),
        verificationUri: z.string(),
        intervalMs: z.number().int().positive(),
      })
      .strict(),
  },
  pollCodexLogin: {
    input: z.object({ sessionId: z.string().trim().min(1) }).strict(),
    output: z
      .object({
        status: z.enum(["pending", "complete", "failed"]),
        accountId: z.string().optional(),
        error: z.string().optional(),
      })
      .strict(),
  },
  startClaudeLogin: {
    input: z.object({ accountId: z.string().trim().min(1) }).strict(),
    output: z
      .object({
        sessionId: z.string(),
        authorizeUrl: z.string(),
      })
      .strict(),
  },
  completeClaudeLogin: {
    input: z
      .object({
        sessionId: z.string().trim().min(1),
        code: z.string().trim().min(1),
      })
      .strict(),
    output: z.object({ success: z.boolean() }).strict(),
  },
});

export default function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    enableClaudeCode: {
      type: "boolean",
      label: "Enable Claude Code",
      description: "Show Claude Code usage in the sidebar footer.",
      default: false,
    },
    enableCodex: {
      type: "boolean",
      label: "Enable Codex",
      description: "Show Codex usage in the sidebar footer.",
      default: true,
    },
    enableGrok: {
      type: "boolean",
      label: "Enable Grok",
      description: "Show Grok usage in the sidebar footer.",
      default: false,
    },
    enableOpenCode: {
      type: "boolean",
      label: "Enable OpenCode",
      description: "Show OpenCode usage in the sidebar footer.",
      default: false,
    },
    enableAntigravity: {
      type: "boolean",
      label: "Enable Gemini",
      description: "Show Gemini usage in the sidebar footer.",
      default: true,
    },
    compactLimit: {
      type: "select",
      label: "Compact limit",
      description: "Choose which limit the compact percentage and bar show.",
      options: [...COMPACT_LIMIT_OPTIONS],
      default: "Weekly",
    },
  });

  const resetGate = createResetActionGate(
    async (idempotencyKey, targetAccountId) => {
      if (targetAccountId) {
        const outcome = await consumeAccountRateLimitResetCredit(
          targetAccountId,
          undefined,
          idempotencyKey,
        );
        return outcome;
      }
      return await consumeCodexRateLimitResetCredit(idempotencyKey);
    },
  );

  let lastKnownCodexResetCount: number | null = null;

  bb.rpc.register(usageRpcContract, {
    async getPreferences() {
      const preferences = await settings.get();
      return {
        enabledProviderIds: enabledSidebarProviderIds(preferences),
        compactLimit: normalizeCompactLimitOption(preferences.compactLimit),
      };
    },
    async getUsage({ threadId, refresh }) {
      const snapshot = await loadUsageSnapshot(bb.sdk, threadId);
      const preferences = await settings.get();
      const antigravityUsage = preferences.enableAntigravity
        ? await getOrRefreshAntigravityUsage()
        : null;
      let providers = antigravityUsage
        ? [
            ...snapshot.providers.filter((provider) => provider.id !== "antigravity"),
            antigravityUsage,
          ]
        : snapshot.providers.filter((provider) => provider.id !== "antigravity");
      if (preferences.enableClaudeCode) {
        const pooledClaude = await fetchClaudePoolAccounts(undefined, refresh === true)
          .then((accounts) => (accounts === null ? null : pooledClaudeUsage(accounts)))
          .catch((error: unknown) => {
            bb.log.warn(`Claude pool usage could not be loaded: ${error instanceof Error ? error.message : String(error)}`);
            return null;
          });
        const bbClaude = providers.find((provider) => provider.id === "claudeCode");
        const claude = pooledClaude ?? (bbClaude?.status === "ok" ? bbClaude : await getOmpClaudeUsage());
        providers = bbClaude === undefined
          ? [...providers, claude]
          : providers.map((provider) => (provider.id === "claudeCode" ? claude : provider));
      }
      const codexIsAvailable = snapshot.providers.some(
        (provider) => provider.id === "codex" && provider.status === "ok",
      );
      if (codexIsAvailable) {
        try {
          const accountsResult = await fetchCodexAccounts().catch(() => null);
          const activeAccount = accountsResult?.accounts.find(
            (a) => a.id === accountsResult.activeAccountId || a.isPrimary,
          );
          if (
            activeAccount &&
            activeAccount.resetCredits !== undefined &&
            activeAccount.resetCredits !== null
          ) {
            lastKnownCodexResetCount = activeAccount.resetCredits;
          } else {
            lastKnownCodexResetCount = await readCodexResetCredits();
          }
          if (accountsResult && accountsResult.accounts.length > 0) {
            const pooledWindows = computePooledCodexWindows(
              accountsResult.accounts,
            );
            if (pooledWindows.length > 0) {
              const enabledAccounts = accountsResult.accounts.filter(
                (a) => a.enabled,
              );
              providers = providers.map((p) => {
                if (p.id === "codex") {
                  return {
                    ...p,
                    planLabel:
                      enabledAccounts.length > 1
                        ? `Pooled (${enabledAccounts.length} accounts)`
                        : p.planLabel,
                    accountEmail:
                      enabledAccounts.length > 1
                        ? `${enabledAccounts.length} accounts pooled · Active: ${activeAccount?.label ?? activeAccount?.email ?? "none"}`
                        : (activeAccount?.email ?? p.accountEmail),
                    windows: pooledWindows.map((w) => ({
                      label: w.label,
                      usedPercent: w.usedPercent,
                      barPercent: w.barPercent,
                      resetsAt: w.resetsAt,
                      cost: null,
                    })),
                  };
                }
                return p;
              });
            }
          }
        } catch (error) {
          bb.log.warn(`Codex usage reset availability could not be loaded: ${error instanceof Error ? error.message : String(error)}`);
        }
      } else {
        lastKnownCodexResetCount = null;
      }
      resetGate.setAvailableCount(lastKnownCodexResetCount);
      return withCodexResetCredits({ ...snapshot, providers }, lastKnownCodexResetCount);
    },
    async prepareReset(input?: { accountId?: string } | null): Promise<ResetPrepareResult> {
      let countOverride: number | null | undefined = undefined;
      let targetAccountId = input?.accountId;
      if (targetAccountId) {
        const accountsResult = await fetchCodexAccounts().catch(() => null);
        const account = accountsResult?.accounts.find((a) => a.id === targetAccountId);
        if (account && account.resetCredits !== undefined && account.resetCredits !== null) {
          countOverride = account.resetCredits;
        }
      } else if (!targetAccountId) {
        const accountsResult = await fetchCodexAccounts().catch(() => null);
        const activeAccount = accountsResult?.accounts.find(
          (a) => a.id === accountsResult.activeAccountId || a.isPrimary,
        );
        if (activeAccount && activeAccount.resetCredits !== undefined && activeAccount.resetCredits !== null) {
          countOverride = activeAccount.resetCredits;
          targetAccountId = activeAccount.id;
        }
      }
      return resetGate.prepare({
        availableCountOverride: countOverride,
        targetAccountId,
      });
    },
    async consumeReset({ confirmationToken }) {
      return {
        outcome: await resetGate.consume(confirmationToken),
      };
    },
    async getCodexAccounts() {
      return await fetchCodexAccounts();
    },
    async switchCodexAccount({ accountId }) {
      return await switchCodexAccount(accountId);
    },
    async toggleCodexAccount({ accountId, enabled }) {
      return await toggleCodexAccount(accountId, enabled);
    },
    async removeCodexAccount({ accountId }) {
      return await removeCodexAccount(accountId);
    },
    async importCodexAccount() {
      return await importCodexAccount();
    },
    async startCodexLogin({ accountId }) {
      return await startCodexLogin(accountId);
    },
    async pollCodexLogin({ sessionId }) {
      return await pollCodexLogin(sessionId);
    },
    async consumeClaudeReset({ accountId, grantId, requestId }) {
      await consumeClaudeReset(accountId, grantId, requestId);
      return { success: true };
    },
    async startClaudeLogin({ accountId }) {
      return await startClaudeRelogin(accountId);
    },
    async completeClaudeLogin({ sessionId, code }) {
      return await completeClaudeLogin(sessionId, code);
    },
  });
}
