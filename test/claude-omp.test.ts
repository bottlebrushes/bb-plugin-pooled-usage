import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  normalizeClaudeOAuthUsage,
  readOmpAnthropicCredential,
} from "../lib/claude-omp-probe.ts";
import { sidebarUsagePrimarySummary } from "../lib/sidebar-usage.ts";

test("reads the newest enabled Anthropic OAuth login from omp", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "usage-tracker-omp-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = path.join(dir, "agent.db");
  const db = new DatabaseSync(dbPath);
  db.exec(`CREATE TABLE auth_credentials (
    id INTEGER PRIMARY KEY, provider TEXT, credential_type TEXT, data TEXT,
    disabled_cause TEXT, identity_key TEXT, created_at INTEGER, updated_at INTEGER)`);
  const insert = db.prepare(
    "INSERT INTO auth_credentials (provider, credential_type, data, disabled_cause, updated_at) VALUES (?, ?, ?, ?, ?)",
  );
  const login = (access: string) =>
    JSON.stringify({ access, refresh: "r", expires: 1_000, email: `${access}@example.com` });
  insert.run("anthropic", "oauth", login("older"), null, 1);
  insert.run("anthropic", "oauth", login("current"), null, 2);
  insert.run("anthropic", "oauth", login("disabled"), "revoked", 3);
  insert.run("anthropic", "api_key", login("key"), null, 4);
  insert.run("openai-codex", "oauth", login("codex"), null, 5);
  db.close();

  assert.deepEqual(readOmpAnthropicCredential(dbPath), {
    access: "current",
    expires: 1_000,
    email: "current@example.com",
  });
  assert.equal(readOmpAnthropicCredential(path.join(dir, "missing.db")), null);
});

test("maps Claude OAuth usage onto the five-hour and weekly compact limits", () => {
  const provider = normalizeClaudeOAuthUsage(
    {
      five_hour: { utilization: 12.5, resets_at: "2026-09-30T00:40:00.297187+00:00" },
      seven_day: { utilization: 41, resets_at: "2026-10-02T05:00:00+00:00" },
      seven_day_opus: null,
      limits: [
        { kind: "weekly_scoped", percent: 7, scope: { model: { display_name: "Opus" } } },
        { kind: "weekly_scoped", percent: 9, scope: { model: { display_name: "opus" } } },
        { kind: "daily", percent: 50, scope: { model: { display_name: "Sonnet" } } },
      ],
    },
    {
      account: { email: "profile@example.com" },
      organization: { organization_type: "claude_max", rate_limit_tier: "default_claude_max_20x" },
    },
    "fallback@example.com",
  );

  assert.equal(provider.status, "ok");
  assert.equal(provider.planLabel, "Max (20x)");
  assert.equal(provider.accountEmail, "profile@example.com");
  assert.deepEqual(
    provider.windows.map((window) => [window.label, window.usedPercent, window.resetsAt]),
    [
      ["Current session", 12.5, "2026-09-30T00:40:00.297Z"],
      ["Weekly limit", 41, "2026-10-02T05:00:00.000Z"],
      ["Opus", 7, null],
    ],
  );
  assert.equal(sidebarUsagePrimarySummary(provider, "Five-hour"), "12.5%");
  assert.equal(sidebarUsagePrimarySummary(provider, "Weekly"), "41%");
});

test("keeps usage when the profile lookup is unavailable", () => {
  const provider = normalizeClaudeOAuthUsage(
    { five_hour: { utilization: 3, resets_at: null }, seven_day: null },
    null,
    "fallback@example.com",
  );
  assert.equal(provider.accountEmail, "fallback@example.com");
  assert.equal(provider.planLabel, null);
  assert.deepEqual(provider.windows.map((window) => window.label), ["Current session"]);
});
