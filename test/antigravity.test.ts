import assert from "node:assert/strict";
import test from "node:test";
import { normalizeAntigravityOutput } from "../lib/antigravity-probe.ts";
import { enabledSidebarProviderIds } from "../lib/preferences.ts";
import { calculateDrainClipY } from "../lib/provider-marks.ts";
import {
  sidebarUsageDetailRows,
  sidebarUsagePrimarySummary,
} from "../lib/sidebar-usage.ts";

test("adds Antigravity without removing the v0.1.6 providers", () => {
  assert.deepEqual(
    enabledSidebarProviderIds({
      enableClaudeCode: true,
      enableCodex: true,
      enableGrok: true,
      enableOpenCode: true,
      enableAntigravity: true,
    }),
    ["claudeCode", "codex", "grok", "openCode", "antigravity"],
  );
});

test("normalizes Antigravity quota groups", () => {
  const provider = normalizeAntigravityOutput({
    plan: "Google AI Pro",
    groups: [
      {
        name: "Gemini Models",
        windows: [
          { label: "5h", remaining_fraction: 0.875 },
          { label: "weekly", remaining_fraction: 0.61 },
        ],
      },
      {
        name: "Claude and GPT models",
        windows: [
          { label: "5h", remaining_fraction: 0.42 },
          { label: "weekly", remaining_fraction: 0.93 },
        ],
      },
    ],
  });

  assert.equal(provider.status, "ok");
  assert.deepEqual(provider.windows.map((window) => window.label), [
    "Gemini: 5-hour limit",
    "Gemini: Weekly limit",
    "Claude/GPT: 5-hour limit",
    "Claude/GPT: Weekly limit",
  ]);
  assert.equal(sidebarUsagePrimarySummary(provider, "Five-hour"), "58%");
  assert.equal(sidebarUsagePrimarySummary(provider, "Weekly"), "39%");
  assert.equal(sidebarUsageDetailRows(provider).length, 4);
});

test("normalizes agy command-data buckets", () => {
  const provider = normalizeAntigravityOutput({
    command: {
      data: {
        groups: [
          {
            name: "Gemini Models",
            buckets: [
              { name: "Weekly Limit Remaining", remaining_fraction: 0.86 },
            ],
          },
        ],
      },
    },
  });

  assert.equal(provider.windows[0]?.label, "Gemini: Weekly limit");
  assert.ok(Math.abs((provider.windows[0]?.usedPercent ?? 0) - 14) < 1e-12);
});

test("calibrates visual drainage for Gemini star based on surface area", () => {
  // 0% used -> clipY is 0, full height 1
  assert.deepEqual(calculateDrainClipY("antigravity", 0), { clipY: 0, clipHeight: 1 });
  assert.deepEqual(calculateDrainClipY("antigravity", null), { clipY: 0, clipHeight: 1 });

  // 100% used -> clipY is 1, height 0
  assert.deepEqual(calculateDrainClipY("antigravity", 100), { clipY: 1, clipHeight: 0 });

  // 20% used on Gemini: linear height cut would be 0.20, but area calibration
  // cuts down to ~0.385 so 20% of the star's luminous area is drained.
  const gemini20 = calculateDrainClipY("antigravity", 20);
  assert.ok(gemini20.clipY > 0.35 && gemini20.clipY < 0.42);
  assert.ok(Math.abs(gemini20.clipY + gemini20.clipHeight - 1) < 1e-9);

  // 15% used on Claude: a 0.15 height cut drains only ~7.7% of the starburst,
  // so area calibration cuts down to ~0.226.
  const claude15 = calculateDrainClipY("claudeCode", 15);
  assert.ok(claude15.clipY > 0.21 && claude15.clipY < 0.24);
  assert.ok(Math.abs(claude15.clipY + claude15.clipHeight - 1) < 1e-9);

  // Providers without a measured table use a linear cut
  const codex20 = calculateDrainClipY("codex", 20);
  assert.deepEqual(codex20, { clipY: 0.2, clipHeight: 0.8 });
});
