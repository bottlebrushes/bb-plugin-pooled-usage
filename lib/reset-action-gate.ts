import { randomBytes, randomUUID } from "node:crypto";

const RESET_CONFIRMATION_TTL_MS = 2 * 60_000;
const MAX_PENDING_ATTEMPTS = 128;

export type ResetConsumptionOutcome =
  | "reset"
  | "nothingToReset"
  | "noCredit"
  | "alreadyRedeemed";

export type ResetPrepareResult =
  | {
      outcome: "ready";
      confirmationToken: string;
      expiresAtMs: number;
      availableCount: number;
    }
  | {
      outcome: "unavailable" | "no-credit";
      message: string;
    };

export interface ResetPrepareOptions {
  availableCountOverride?: number | null;
  targetAccountId?: string;
}

export interface ResetActionGate {
  setAvailableCount(availableCount: number | null): void;
  prepare(options?: ResetPrepareOptions): ResetPrepareResult;
  consume(confirmationToken: string): Promise<
    ResetConsumptionOutcome | "confirmation-invalid" | "confirmation-expired"
  >;
}

interface ResetAttempt {
  idempotencyKey: string;
  expiresAtMs: number;
  targetAccountId?: string;
  result?: ResetConsumptionOutcome;
  inFlight?: Promise<ResetConsumptionOutcome>;
}

export function createResetActionGate(
  consumeReset: (
    idempotencyKey: string,
    targetAccountId?: string,
  ) => Promise<ResetConsumptionOutcome>,
  now: () => number = Date.now,
): ResetActionGate {
  let availableCount: number | null = null;
  const attempts = new Map<string, ResetAttempt>();

  const pruneAttempts = (timestamp: number): void => {
    for (const [token, attempt] of attempts) {
      if (attempt.inFlight === undefined && attempt.expiresAtMs <= timestamp) {
        attempts.delete(token);
      }
    }
  };

  return {
    setAvailableCount(nextAvailableCount) {
      availableCount = nextAvailableCount;
    },

    prepare(options?: ResetPrepareOptions) {
      const timestamp = Math.trunc(now());
      pruneAttempts(timestamp);
      const count =
        options?.availableCountOverride !== undefined
          ? options.availableCountOverride
          : availableCount;
      if (count === null) {
        return {
          outcome: "unavailable",
          message: "Usage reset availability is unavailable.",
        };
      }
      if (count === 0) {
        return {
          outcome: "no-credit",
          message: "No usage resets are available.",
        };
      }
      if (attempts.size >= MAX_PENDING_ATTEMPTS) {
        return {
          outcome: "unavailable",
          message: "A usage reset confirmation is already pending.",
        };
      }

      const expiresAtMs = timestamp + RESET_CONFIRMATION_TTL_MS;
      const confirmationToken = randomBytes(32).toString("base64url");
      attempts.set(confirmationToken, {
        idempotencyKey: randomUUID(),
        expiresAtMs,
        targetAccountId: options?.targetAccountId,
      });
      return {
        outcome: "ready",
        confirmationToken,
        expiresAtMs,
        availableCount: count,
      };
    },

    async consume(confirmationToken) {
      const timestamp = Math.trunc(now());
      const attempt = attempts.get(confirmationToken);
      if (attempt === undefined) return "confirmation-invalid";
      if (attempt.expiresAtMs <= timestamp && attempt.inFlight === undefined) {
        attempts.delete(confirmationToken);
        return "confirmation-expired";
      }
      if (attempt.result !== undefined) return attempt.result;
      if (attempt.inFlight !== undefined) return attempt.inFlight;

      availableCount = null;
      const request = consumeReset(attempt.idempotencyKey, attempt.targetAccountId);
      attempt.inFlight = request;
      try {
        const result = await request;
        attempt.result = result;
        return result;
      } finally {
        attempt.inFlight = undefined;
      }
    },
  };
}
