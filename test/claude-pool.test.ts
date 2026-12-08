import assert from "node:assert/strict";
import test from "node:test";
import { pooledClaudeUsage, type RawClaudePoolAccount } from "../lib/claude-pool.ts";
import { sidebarUsageDetailRows } from "../lib/sidebar-usage.ts";

const NOW = Date.UTC(2026, 9, 20, 0);

const account = (
  overrides: Partial<RawClaudePoolAccount> & Pick<RawClaudePoolAccount, "id">,
): RawClaudePoolAccount => ({
  provider: "claude",
  email: `${overrides.id}@example.com`,
  enabled: true,
  priority: 100,
  status: "ready",
  ...overrides,
});

const fiveHour = (utilization: number, resetAt: number | null) => ({
  windowMinutes: 300,
  utilization,
  resetAt,
});
const weekly = (utilization: number, resetAt: number | null) => ({
  windowMinutes: 10080,
  utilization,
  resetAt,
});

test("averages enabled Claude pool accounts and resets at the earliest window", () => {
  const usage = pooledClaudeUsage(
    [
      account({
        id: "second",
        createdAt: 2,
        limitWindows: [
          fiveHour(0.16, Date.UTC(2026, 9, 20, 2)),
          weekly(0.3, Date.UTC(2026, 9, 23, 5)),
        ],
        familyWeekly: { fable: { utilization: 0.1, resetAt: Date.UTC(2026, 9, 23, 5) }, opus: null },
      }),
      account({
        id: "first",
        createdAt: 1,
        limitWindows: [fiveHour(0, null), weekly(0, Date.UTC(2026, 9, 24, 4))],
        familyWeekly: { fable: { utilization: 0, resetAt: Date.UTC(2026, 9, 24, 4) }, opus: null },
      }),
      account({ id: "off", enabled: false, priority: 1, limitWindows: [weekly(1, null)] }),
    ],
    NOW,
  );
  assert.ok(usage);

  assert.equal(usage.planLabel, "Pooled (2 accounts)");
  assert.deepEqual(
    sidebarUsageDetailRows(usage).map(({ label, window }) => [label, window?.usedPercent, window?.resetsAt]),
    [
      ["5-hour limit", 8, "2026-10-20T02:00:00.000Z"],
      ["Weekly limit", 15, "2026-10-23T05:00:00.000Z"],
      ["Fable", 5, "2026-10-23T05:00:00.000Z"],
    ],
  );
  assert.deepEqual(
    usage.poolAccounts?.map((a) => [a.label, a.enabled, a.fiveHourPercent, a.weeklyPercent]),
    [
      ["off@example.com", false, null, 100],
      ["first@example.com", true, 0, 0],
      ["second@example.com", true, 16, 30],
    ],
  );
});

test("counts a window whose reset has passed as empty, and a missing window as unreported", () => {
  const usage = pooledClaudeUsage(
    [
      account({
        id: "stale",
        limitWindows: [fiveHour(0.9, NOW - 60_000), weekly(0.62, Date.UTC(2026, 9, 21, 5))],
      }),
      account({ id: "weekly-only", limitWindows: [weekly(0.2, Date.UTC(2026, 9, 26, 15))] }),
    ],
    NOW,
  );
  assert.ok(usage);

  assert.deepEqual(
    sidebarUsageDetailRows(usage).map(({ label, window }) => [label, window?.usedPercent, window?.resetsAt]),
    [
      ["5-hour limit", 0, null],
      ["Weekly limit", 41, "2026-10-21T05:00:00.000Z"],
    ],
  );
  assert.deepEqual(
    usage.poolAccounts?.map((a) => [a.label, a.fiveHourPercent, a.weeklyPercent]),
    [
      ["stale@example.com", 0, 62],
      ["weekly-only@example.com", null, 20],
    ],
  );
});

test("reports no pool usage when every Claude account is disabled", () => {
  assert.equal(
    pooledClaudeUsage([account({ id: "off", enabled: false, limitWindows: [weekly(0.5, null)] })], NOW),
    null,
  );
});

test("an exhausted account resets when its last blocking window or pool hold ends", () => {
  const weeklyReset = Date.UTC(2026, 9, 23, 5);
  const usage = pooledClaudeUsage(
    [
      account({
        id: "weekly-out",
        status: "exhausted",
        limitWindows: [fiveHour(0.2, Date.UTC(2026, 9, 20, 2)), { ...weekly(1, weeklyReset), status: "rejected" }],
        familyWeekly: { fable: { utilization: 0.05, resetAt: Date.UTC(2026, 9, 22, 5), status: "allowed" } },
        heldUntil: NOW - 60_000,
      }),
      account({
        id: "held",
        status: "exhausted",
        limitWindows: [fiveHour(1, Date.UTC(2026, 9, 20, 2))],
        heldUntil: Date.UTC(2026, 9, 20, 3),
      }),
      account({ id: "ready", limitWindows: [fiveHour(0.9, Date.UTC(2026, 9, 20, 1)), weekly(0.1, weeklyReset)] }),
    ],
    NOW,
  );
  assert.deepEqual(
    usage?.poolAccounts?.map((a) => [a.label, a.resetsAt]),
    [
      ["weekly-out@example.com", "2026-10-23T05:00:00.000Z"],
      ["held@example.com", "2026-10-20T03:00:00.000Z"],
      ["ready@example.com", "2026-10-23T05:00:00.000Z"],
    ],
  );
});

test("the five-hour window averages only accounts that can serve, counting unopened windows as unused", () => {
  const weeklyReset = Date.UTC(2026, 9, 23, 5);
  const usage = pooledClaudeUsage(
    [
      account({
        id: "refused",
        status: "exhausted",
        observedAt: NOW,
        limitWindows: [{ ...weekly(1, weeklyReset), status: "rejected" }],
        familyWeekly: { fable: { utilization: 0.05, resetAt: weeklyReset } },
      }),
      account({
        id: "idle",
        observedAt: NOW,
        limitWindows: [weekly(0, weeklyReset)],
        familyWeekly: { fable: { utilization: 0, resetAt: weeklyReset } },
      }),
      account({
        id: "busy",
        observedAt: NOW,
        limitWindows: [fiveHour(0.86, Date.UTC(2026, 9, 20, 2)), weekly(0.14, weeklyReset)],
        familyWeekly: { fable: { utilization: 0.02, resetAt: weeklyReset } },
      }),
    ],
    NOW,
  );
  assert.ok(usage);
  assert.deepEqual(
    sidebarUsageDetailRows(usage).map(({ label, window }) => [label, window?.usedPercent, window?.resetsAt]),
    [
      ["5-hour limit", 43, "2026-10-20T02:00:00.000Z"],
      ["Weekly limit", 38, "2026-10-23T05:00:00.000Z"],
      ["Fable", 2, "2026-10-23T05:00:00.000Z"],
    ],
  );
  assert.deepEqual(
    usage.poolAccounts?.map((a) => [a.label, a.fiveHourPercent, a.weeklyPercent]),
    [
      ["refused@example.com", 0, 100],
      ["idle@example.com", 0, 0],
      ["busy@example.com", 86, 14],
    ],
  );
});
