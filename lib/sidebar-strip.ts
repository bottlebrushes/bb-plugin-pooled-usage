import {
  formatResetCredits,
  formatResetTime,
  formatUsedPercent,
  providerStatusLabel,
  usageLevel,
  type ClaudeResetGrant,
  type PoolAccountUsage,
  type ProviderUsage,
  type UsageSnapshot,
  type UsageWindow,
} from "./usage.ts";

import {
  normalizeCompactLimitOption,
  SIDEBAR_PROVIDER_IDS,
  type CompactLimitOption,
  type SidebarProviderId,
} from "./preferences.ts";
import { createDrainableMark, providerMark } from "./provider-marks.ts";
import {
  computePooledCodexWindows,
  highestSidebarUsagePrimary,
  mergeLastKnownWindows,
  selectSidebarUsagePrimary,
  sidebarUsageDetailRows,
  sidebarUsageWindows,
  sidebarUsagePrimaryAccessibleText,
  sidebarUsagePrimarySelectionSummary,
  type SidebarUsageOverviewItem,
} from "./sidebar-usage.ts";
import type { CodexAccountSummary } from "./codex-accounts.ts";

const ROOT_ATTRIBUTE = "data-usage-tracker-sidebar";
const CACHE_KEY = "bb:usage-tracker:sidebar:last-known";
const PREFERENCES_CACHE_KEY = "bb:usage-tracker:sidebar:enabled-providers";
const COMPACT_LIMIT_CACHE_KEY = "bb:usage-tracker:sidebar:compact-limit";
const AUTO_REFRESH_MS = 5 * 60_000;
const PREFERENCES_REFRESH_MS = 5_000;
const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const DETAILS_ID_PREFIX = "usage-tracker-sidebar-details";
const OVERVIEW_DETAILS_ID = "usage-tracker-sidebar-overview";

interface RpcEnvelope<T> {
  ok: boolean;
  result?: T;
  error?: { message?: string };
}

interface PreferencesResult {
  enabledProviderIds: SidebarProviderId[];
  compactLimit: CompactLimitOption;
}

interface ResetPrepareResult {
  outcome: "ready" | "unavailable" | "no-credit";
  confirmationToken?: string;
  expiresAtMs?: number;
  availableCount?: number;
  message?: string;
}

interface ResetConfirmation {
  confirmationToken: string;
  availableCount: number;
  expiresAtMs: number;
}

interface ResetMessage {
  kind: "info" | "success" | "error";
  text: string;
}

type ResetConsumptionOutcome =
  | "reset"
  | "nothingToReset"
  | "noCredit"
  | "alreadyRedeemed"
  | "confirmation-invalid"
  | "confirmation-expired";

type ResetRpcMethod = "prepareReset" | "consumeReset";

type SidebarFocusTarget =
  | { kind: "provider"; providerId: SidebarProviderId }
  | { kind: "summary" }
  | { kind: "close" }
  | { kind: "windows" }
  | { kind: "refresh" }
  | { kind: "reset" }
  | { kind: "relogin" }
  | null;

type ReloginProvider = "claude" | "codex";

/** An in-progress Account Pooler re-login for one errored account. */
interface AccountReloginState {
  provider: ReloginProvider;
  accountId: string;
  label: string;
  /** Null until the pool has started the login session. */
  sessionId: string | null;
  /** Claude authorize URL or Codex device verification URL. */
  url: string | null;
  /** Codex device code the user types on the verification page. */
  userCode: string | null;
  /** Code pasted back from Claude's callback page. */
  code: string;
  busy: boolean;
  error: string | null;
}

interface AccountReloginNotice {
  accountId: string;
  text: string;
}

interface AccountReloginActions {
  state: AccountReloginState | null;
  notice: AccountReloginNotice | null;
  onStart: (provider: ReloginProvider, accountId: string, label: string) => void;
  onCodeInput: (code: string) => void;
  onComplete: () => void;
  onCancel: () => void;
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== undefined) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

async function callUsageRpc<T>(
  method: string,
  body: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(
    `/api/v1/plugins/usage-tracker/rpc/${method}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      credentials: "same-origin",
      signal,
    },
  );
  const payload = (await response.json()) as RpcEnvelope<T>;
  if (!response.ok || !payload.ok || payload.result === undefined) {
    throw new Error(payload.error?.message ?? `Operation ${method} failed.`);
  }
  return payload.result;
}

const callResetRpc = callUsageRpc;

function providerGlyph(providerId: SidebarProviderId): SVGSVGElement {
  const mark = providerMark(providerId);
  const svg = document.createElementNS(SVG_NAMESPACE, "svg");
  svg.setAttribute("viewBox", mark.viewBox);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  if (mark.fillRule !== undefined) svg.setAttribute("fill-rule", mark.fillRule);
  const paths =
    mark.paths ?? (mark.path === undefined ? [] : [{ d: mark.path }]);
  for (const definition of paths) {
    const path = document.createElementNS(SVG_NAMESPACE, "path");
    path.setAttribute("d", definition.d);
    if (definition.fillOpacity !== undefined) {
      path.setAttribute("fill-opacity", String(definition.fillOpacity));
    }
    svg.append(path);
  }
  return svg;
}

function summaryGlyph(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NAMESPACE, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const path = document.createElementNS(SVG_NAMESPACE, "path");
  path.setAttribute(
    "d",
    "M4 19h16v2H4zm1-7h3v6H5zm5-5h3v11h-3zm5 3h3v8h-3z",
  );
  svg.append(path);
  return svg;
}

function refreshGlyph(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NAMESPACE, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  const path = document.createElementNS(SVG_NAMESPACE, "path");
  path.setAttribute("d", "M20 6v5h-5M4 18v-5h5M6.1 9a7 7 0 0 1 11.7-2.5L20 11M4 13l2.2 4.5A7 7 0 0 0 18 15");
  svg.append(path);
  return svg;
}

function closeGlyph(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NAMESPACE, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  const first = document.createElementNS(SVG_NAMESPACE, "path");
  first.setAttribute("d", "M7 7l10 10");
  const second = document.createElementNS(SVG_NAMESPACE, "path");
  second.setAttribute("d", "M17 7L7 17");
  svg.append(first, second);
  return svg;
}

function checkmarkGlyph(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NAMESPACE, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  const path = document.createElementNS(SVG_NAMESPACE, "path");
  path.setAttribute("d", "M3.5 8.5l3 3 6-6");
  svg.append(path);
  return svg;
}

function dotGlyph(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NAMESPACE, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "currentColor");
  const circle = document.createElementNS(SVG_NAMESPACE, "circle");
  circle.setAttribute("cx", "8");
  circle.setAttribute("cy", "8");
  circle.setAttribute("r", "3.5");
  svg.append(circle);
  return svg;
}

function emptyProvider(providerId: SidebarProviderId): ProviderUsage {
  const names: Readonly<Record<SidebarProviderId, string>> = {
    claudeCode: "Claude Code",
    codex: "Codex",
    grok: "Grok",
    openCode: "OpenCode",
    antigravity: "Gemini",
  };
  return {
    id: providerId,
    name: names[providerId],
    status: "error",
    accountEmail: null,
    planLabel: null,
    message: "Usage is loading.",
    windows: [],
  };
}

function readCachedSnapshot(): UsageSnapshot | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "null");
    if (
      value === null ||
      typeof value !== "object" ||
      !Array.isArray((value as Partial<UsageSnapshot>).providers)
    ) {
      return null;
    }
    return value as UsageSnapshot;
  } catch {
    return null;
  }
}

function cacheSnapshot(snapshot: UsageSnapshot): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(snapshot));
  } catch {
    // Storage is an optimization. The live strip still works without it.
  }
}

function isSidebarProviderId(value: unknown): value is SidebarProviderId {
  return SIDEBAR_PROVIDER_IDS.some((providerId) => providerId === value);
}

function detailsId(providerId: string): string {
  return `${DETAILS_ID_PREFIX}-${providerId}`;
}

function activeSidebarFocusTarget(root: HTMLElement): SidebarFocusTarget {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !root.contains(active)) return null;
  if (active.classList.contains("usage-tracker-sidebar__close")) {
    return { kind: "close" };
  }
  if (active.classList.contains("usage-tracker-sidebar__windows")) {
    return { kind: "windows" };
  }
  if (active.classList.contains("usage-tracker-sidebar__refresh")) {
    return { kind: "refresh" };
  }
  if (active.classList.contains("usage-tracker-sidebar__reset-action")) {
    return { kind: "reset" };
  }
  if (active.classList.contains("usage-tracker-sidebar__relogin-input")) {
    return { kind: "relogin" };
  }
  if (active.classList.contains("usage-tracker-sidebar__summary")) {
    return { kind: "summary" };
  }
  if (isSidebarProviderId(active.dataset.provider)) {
    return { kind: "provider", providerId: active.dataset.provider };
  }
  return null;
}

function focusSidebarTarget(
  root: HTMLElement,
  target: Exclude<SidebarFocusTarget, null>,
): boolean {
  let element: HTMLElement | null;
  switch (target.kind) {
    case "provider":
      element =
        Array.from(
          root.querySelectorAll<HTMLElement>(
            ".usage-tracker-sidebar__provider, .usage-tracker-sidebar__overview-provider",
          ),
        ).find((candidate) => candidate.dataset.provider === target.providerId) ??
        null;
      break;
    case "summary":
      element = root.querySelector<HTMLElement>(
        ".usage-tracker-sidebar__summary",
      );
      break;
    case "close":
      element = root.querySelector<HTMLElement>(
        ".usage-tracker-sidebar__close",
      );
      break;
    case "windows":
      element = root.querySelector<HTMLElement>(
        ".usage-tracker-sidebar__windows",
      );
      break;
    case "refresh":
      element = root.querySelector<HTMLElement>(
        ".usage-tracker-sidebar__refresh",
      );
      break;
    case "reset":
      element = root.querySelector<HTMLElement>(
        ".usage-tracker-sidebar__reset-confirm",
      );
      if (element === null) {
        element = root.querySelector<HTMLElement>(
          ".usage-tracker-sidebar__reset-start",
        );
      }
      break;
    case "relogin":
      element =
        root.querySelector<HTMLElement>(".usage-tracker-sidebar__relogin-input") ??
        root.querySelector<HTMLElement>(".usage-tracker-sidebar__relogin-link");
      element?.focus({ preventScroll: true });
      if (element instanceof HTMLInputElement) {
        element.setSelectionRange(element.value.length, element.value.length);
      }
      return element !== null && document.activeElement === element;
  }
  element?.focus({ preventScroll: true });
  return element !== null && document.activeElement === element;
}

function readCachedProviderIds(): SidebarProviderId[] {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem(PREFERENCES_CACHE_KEY) ?? "null",
    );
    if (
      !Array.isArray(value) ||
      value.some((providerId) => !isSidebarProviderId(providerId)) ||
      new Set(value).size !== value.length
    ) {
      return [...SIDEBAR_PROVIDER_IDS];
    }
    return SIDEBAR_PROVIDER_IDS.filter((providerId) =>
      value.includes(providerId),
    );
  } catch {
    return [...SIDEBAR_PROVIDER_IDS];
  }
}

function cacheProviderIds(providerIds: readonly SidebarProviderId[]): void {
  try {
    localStorage.setItem(PREFERENCES_CACHE_KEY, JSON.stringify(providerIds));
  } catch {
    // Storage is an optimization. Preferences are still refreshed live.
  }
}

function readCachedCompactLimit(): CompactLimitOption {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem(COMPACT_LIMIT_CACHE_KEY) ?? "null",
    );
    return normalizeCompactLimitOption(value);
  } catch {
    return "Weekly";
  }
}

function cacheCompactLimit(compactLimit: CompactLimitOption): void {
  try {
    localStorage.setItem(COMPACT_LIMIT_CACHE_KEY, JSON.stringify(compactLimit));
  } catch {
    // Storage is an optimization. Preferences are still refreshed live.
  }
}

function mergeSnapshot(
  current: UsageSnapshot,
  previous: UsageSnapshot | null,
): UsageSnapshot {
  return {
    ...current,
    providers: current.providers.map((provider) =>
      mergeLastKnownWindows(
        provider,
        previous?.providers.find((candidate) => candidate.id === provider.id),
      ),
    ),
  };
}

function progressRail(window: UsageWindow | null): HTMLSpanElement {
  const rail = element("span", "usage-tracker-sidebar__rail");
  rail.dataset.level = usageLevel(window?.usedPercent ?? null);
  const fill = element("span", "usage-tracker-sidebar__fill");
  fill.style.width = `${window?.barPercent ?? 0}%`;
  if (window === null) rail.dataset.empty = "true";
  rail.append(fill);
  return rail;
}

function detailWindowRow(
  label: string,
  window: UsageWindow | null,
): HTMLDivElement {
  const row = element("div", "usage-tracker-sidebar__window");
  row.dataset.level = usageLevel(window?.usedPercent ?? null);
  const heading = element("div", "usage-tracker-sidebar__window-heading");
  heading.append(
    element("span", undefined, label),
    element(
      "strong",
      undefined,
      window === null ? "—" : `${formatUsedPercent(window.usedPercent)}%`,
    ),
  );
  row.append(heading, progressRail(window));
  row.append(
    element(
      "span",
      "usage-tracker-sidebar__reset",
      window === null ? "No limit reported" : formatResetTime(window.resetsAt),
    ),
  );
  return row;
}

export interface ResetWidgetState {
  status: "in-progress" | "success" | "info" | "error";
  title: string;
  detail: string;
}

interface ResetCardActions {
  confirmation: ResetConfirmation | null;
  message: ResetMessage | null;
  widget: ResetWidgetState | null;
  isPreparing: boolean;
  isConsuming: boolean;
  onPrepare: (targetAccountId?: string) => void;
  onCancel: () => void;
  onConsume: (targetAccountId?: string) => void;
  onDismissWidget?: () => void;
}

function resetActionButton(
  label: string,
  className: string,
  disabled: boolean,
  onClick: () => void,
): HTMLButtonElement {
  const button = element(
    "button",
    `usage-tracker-sidebar__reset-action ${className}`,
    label,
  );
  button.type = "button";
  button.disabled = disabled;
  button.setAttribute("aria-disabled", String(disabled));
  button.addEventListener("click", onClick);
  return button;
}

function resetStatusWidget(
  status: "in-progress" | "success" | "info" | "error",
  title: string,
  detail: string,
  onDismiss?: () => void,
): HTMLDivElement {
  const widget = element("div", "usage-tracker-sidebar__reset-widget");
  widget.dataset.status = status;
  widget.setAttribute("role", status === "error" ? "alert" : "status");
  widget.setAttribute("aria-live", "polite");

  const iconContainer = element(
    "div",
    "usage-tracker-sidebar__reset-widget-icon",
  );
  if (status === "in-progress") {
    const spinner = refreshGlyph();
    spinner.classList.add("usage-tracker-sidebar__spin");
    iconContainer.append(spinner);
  } else if (status === "success") {
    iconContainer.append(checkmarkGlyph());
  } else {
    iconContainer.append(dotGlyph());
  }

  const content = element(
    "div",
    "usage-tracker-sidebar__reset-widget-content",
  );
  const titleEl = element(
    "strong",
    "usage-tracker-sidebar__reset-widget-title",
    title,
  );
  const detailEl = element(
    "p",
    "usage-tracker-sidebar__reset-widget-detail",
    detail,
  );
  content.append(titleEl, detailEl);

  widget.append(iconContainer, content);

  if (status !== "in-progress" && onDismiss) {
    const dismissBtn = element(
      "button",
      "usage-tracker-sidebar__reset-widget-dismiss",
      "×",
    );
    dismissBtn.type = "button";
    dismissBtn.setAttribute("aria-label", "Dismiss status");
    dismissBtn.addEventListener("click", onDismiss);
    widget.append(dismissBtn);
  }

  return widget;
}

function resetSection(
  provider: ProviderUsage,
  actions: ResetCardActions,
  viewedAccount?: CodexAccountSummary,
): HTMLDivElement {
  const section = element("div", "usage-tracker-sidebar__resets");
  const heading = element("div", "usage-tracker-sidebar__reset-heading");
  const count =
    viewedAccount?.resetCredits !== undefined && viewedAccount.resetCredits !== null
      ? viewedAccount.resetCredits
      : (provider.resetCredits?.availableCount ?? null);
  heading.append(element("span", undefined, "Usage resets"));
  section.append(heading);

  const summary = element(
    "p",
    "usage-tracker-sidebar__reset-summary",
    count === null
      ? "Reset availability unavailable."
      : formatResetCredits(count),
  );
  section.append(summary);

  if (actions.widget !== null) {
    section.append(
      resetStatusWidget(
        actions.widget.status,
        actions.widget.title,
        actions.widget.detail,
        actions.onDismissWidget,
      ),
    );
  }

  if (count !== null && count > 0 && actions.widget?.status !== "in-progress") {
    if (actions.confirmation === null) {
      section.append(
        resetActionButton(
          actions.isPreparing
            ? "Checking reset availability…"
            : "Use a reset…",
          "usage-tracker-sidebar__reset-start",
          actions.isPreparing || actions.isConsuming,
          () => actions.onPrepare(viewedAccount?.id),
        ),
      );
    } else {
      const confirmation = element(
        "div",
        "usage-tracker-sidebar__reset-confirmation",
      );
      confirmation.setAttribute("role", "alertdialog");
      confirmation.setAttribute("aria-label", "Confirm usage reset");
      confirmation.append(
        element(
          "p",
          undefined,
          `Use one of your ${actions.confirmation.availableCount} usage resets? This consumes one reset and immediately resets an eligible Codex usage window.`,
        ),
      );
      const confirmationActions = element(
        "div",
        "usage-tracker-sidebar__reset-actions",
      );
      confirmationActions.append(
        resetActionButton(
          "Cancel",
          "usage-tracker-sidebar__reset-cancel",
          actions.isConsuming,
          actions.onCancel,
        ),
        resetActionButton(
          actions.isConsuming ? "Using reset…" : "Yes, use reset",
          "usage-tracker-sidebar__reset-confirm",
          actions.isConsuming,
          () => actions.onConsume(viewedAccount?.id),
        ),
      );
      confirmation.append(confirmationActions);
      section.append(confirmation);
    }
  }

  if (actions.message !== null) {
    const message = element(
      "p",
      "usage-tracker-sidebar__reset-message",
      actions.message.text,
    );
    message.dataset.kind = actions.message.kind;
    message.setAttribute(
      "role",
      actions.message.kind === "error" ? "alert" : "status",
    );
    section.append(message);
  }

  return section;
}

/** "Sign in again" for an account the pool marked as errored, hidden while its own flow is open. */
function reloginButton(
  provider: ReloginProvider,
  account: { id: string; label: string; status: string; error: string | null },
  relogin: AccountReloginActions,
): HTMLButtonElement | null {
  if (account.status !== "error" || relogin.state?.accountId === account.id) return null;
  const button = element(
    "button",
    "usage-tracker-sidebar__account-btn usage-tracker-sidebar__account-relogin-btn",
    "Sign in again",
  );
  button.type = "button";
  button.setAttribute("aria-label", `Sign in again to ${account.label}`);
  button.title =
    account.error === null
      ? "Renew this account's login"
      : `${account.error} Renew this account's login.`;
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    relogin.onStart(provider, account.id, account.label);
  });
  return button;
}

function reloginActionButton(
  label: string,
  className: string,
  disabled: boolean,
  onClick: () => void,
): HTMLButtonElement {
  const button = element(
    "button",
    `usage-tracker-sidebar__account-btn ${className}`,
    label,
  );
  button.type = "button";
  button.disabled = disabled;
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    onClick();
  });
  return button;
}

/** The sign-in steps (or the success notice) shown under one pooled account. */
function reloginPanel(
  accountId: string,
  relogin: AccountReloginActions,
): HTMLElement | null {
  const state = relogin.state;
  if (state === null || state.accountId !== accountId) {
    if (relogin.notice?.accountId !== accountId) return null;
    const notice = element(
      "p",
      "usage-tracker-sidebar__account-message",
      relogin.notice.text,
    );
    notice.dataset.kind = "success";
    notice.setAttribute("role", "status");
    return notice;
  }

  const panel = element("div", "usage-tracker-sidebar__relogin");
  panel.setAttribute("role", "group");
  panel.setAttribute("aria-label", `Sign in again to ${state.label}`);
  const text = (value: string): HTMLParagraphElement =>
    element("p", "usage-tracker-sidebar__relogin-text", value);
  const link = (value: string, url: string): HTMLAnchorElement => {
    const anchor = element("a", "usage-tracker-sidebar__relogin-link", value);
    anchor.href = url;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    return anchor;
  };
  const buttons = element("div", "usage-tracker-sidebar__relogin-actions");
  buttons.append(
    reloginActionButton("Cancel", "usage-tracker-sidebar__relogin-cancel", false, relogin.onCancel),
  );

  if (state.sessionId === null || state.url === null) {
    if (state.busy) panel.append(text("Starting sign-in…"));
  } else if (state.provider === "claude") {
    panel.append(
      text(`1. Approve access as ${state.label}:`),
      link("Open Claude sign-in ↗", state.url),
      text("2. Paste the code Claude shows:"),
    );
    const input = element("input", "usage-tracker-sidebar__relogin-input");
    input.type = "text";
    input.value = state.code;
    input.placeholder = "Authentication code";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.disabled = state.busy;
    input.setAttribute("aria-label", `Claude authentication code for ${state.label}`);
    input.addEventListener("input", () => relogin.onCodeInput(input.value));
    input.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      relogin.onComplete();
    });
    panel.append(input);
    buttons.append(
      reloginActionButton(
        state.busy ? "Signing in…" : "Finish",
        "usage-tracker-sidebar__relogin-finish",
        state.busy,
        relogin.onComplete,
      ),
    );
  } else {
    panel.append(text(`Sign in as ${state.label} and enter this code:`));
    const code = element("code", "usage-tracker-sidebar__relogin-code", state.userCode ?? "");
    panel.append(code, link("Open device page ↗", state.url));
    if (state.error === null) panel.append(text("Waiting for approval…"));
  }

  if (state.error !== null) {
    const error = element("p", "usage-tracker-sidebar__relogin-error", state.error);
    error.setAttribute("role", "alert");
    panel.append(error);
    if (!state.busy) {
      buttons.append(
        reloginActionButton(
          "Start again",
          "usage-tracker-sidebar__relogin-restart",
          false,
          () => relogin.onStart(state.provider, state.accountId, state.label),
        ),
      );
    }
  }
  panel.append(buttons);
  return panel;
}

export interface CodexAccountCardActions {
  accounts: CodexAccountSummary[];
  activeAccountId: string | null;
  viewedAccountId?: string | null;
  isLoading: boolean;
  isSwitching: boolean;
  switchingAccountId: string | null;
  message: { kind: "info" | "success" | "error"; text: string } | null;
  onSelect?: (accountId: string) => void;
  onSwitch: (accountId: string) => void;
  onToggle: (accountId: string, enabled: boolean) => void;
  onRemove: (accountId: string) => void;
}

function codexAccountsSection(
  actions: CodexAccountCardActions,
  relogin: AccountReloginActions,
): HTMLDivElement {
  const section = element("div", "usage-tracker-sidebar__accounts");

  const header = element("div", "usage-tracker-sidebar__accounts-header");
  const heading = element("div", "usage-tracker-sidebar__accounts-heading");
  heading.append(
    element("span", undefined, "Pooled Accounts"),
    element(
      "span",
      "usage-tracker-sidebar__accounts-count",
      String(actions.accounts.length),
    ),
  );

  header.append(heading);
  section.append(header);

  if (actions.message !== null) {
    const msg = element(
      "p",
      "usage-tracker-sidebar__account-message",
      actions.message.text,
    );
    msg.dataset.kind = actions.message.kind;
    section.append(msg);
  }

  const list = element("div", "usage-tracker-sidebar__accounts-list");

  if (actions.isLoading && actions.accounts.length === 0) {
    const loading = element(
      "p",
      "usage-tracker-sidebar__account-meta",
      "Loading accounts…",
    );
    list.append(loading);
  } else if (actions.accounts.length === 0) {
    const empty = element(
      "p",
      "usage-tracker-sidebar__account-meta",
      "No pooled accounts found. Click '+ Add account' to connect one.",
    );
    list.append(empty);
  } else {
    for (const account of actions.accounts) {
      const isViewed = actions.viewedAccountId
        ? account.id === actions.viewedAccountId
        : account.isPrimary;
      const item = element("div", "usage-tracker-sidebar__account-item");
      item.dataset.status = account.status;
      item.dataset.active = String(account.isPrimary);
      item.dataset.viewed = String(isViewed);
      item.dataset.enabled = String(account.enabled);

      const main = element("div", "usage-tracker-sidebar__account-main");
      main.title = isViewed
        ? "Viewing this account"
        : "Click to view this account";
      main.addEventListener("click", () => {
        actions.onSelect?.(account.id);
      });

      const indicator = element(
        "div",
        "usage-tracker-sidebar__account-indicator",
      );
      if (account.isPrimary) {
        indicator.append(checkmarkGlyph());
      } else {
        indicator.append(dotGlyph());
        indicator.style.opacity = "0.35";
      }

      const details = element("div", "usage-tracker-sidebar__account-details");
      const nameRow = element("div", "usage-tracker-sidebar__account-name-row");
      const name = element(
        "span",
        "usage-tracker-sidebar__account-name",
        account.label,
      );
      nameRow.append(name);

      if (account.isPrimary) {
        const badge = element(
          "span",
          "usage-tracker-sidebar__account-badge",
          "Active",
        );
        nameRow.append(badge);
      } else if (isViewed) {
        const badge = element(
          "span",
          "usage-tracker-sidebar__account-badge",
          "Viewing",
        );
        nameRow.append(badge);
      } else if (!account.enabled) {
        const badge = element(
          "span",
          "usage-tracker-sidebar__account-badge",
          "Disabled",
        );
        badge.dataset.disabled = "true";
        nameRow.append(badge);
      }

      const metaParts: string[] = [];
      if (account.utilization !== null) {
        metaParts.push(`${account.utilization}% weekly`);
      }
      if (account.resetAt) {
        metaParts.push(formatResetTime(account.resetAt));
      } else if (account.status !== "ready") {
        metaParts.push(account.status);
      }
      if (account.resetCredits !== undefined && account.resetCredits !== null) {
        metaParts.push(formatResetCredits(account.resetCredits));
      }
      const meta = element(
        "span",
        "usage-tracker-sidebar__account-meta",
        metaParts.length > 0
          ? metaParts.join(" · ")
          : (account.email ?? "Codex"),
      );
      if (account.error !== null) meta.title = account.error;

      details.append(nameRow, meta);
      main.append(indicator, details);

      const itemActions = element(
        "div",
        "usage-tracker-sidebar__account-actions",
      );
      const codexRelogin = reloginButton("codex", account, relogin);
      if (codexRelogin !== null) itemActions.append(codexRelogin);

      if (!account.isPrimary) {
        const isThisSwitching =
          actions.isSwitching && actions.switchingAccountId === account.id;
        if (account.enabled) {
          const switchBtn = element(
            "button",
            "usage-tracker-sidebar__account-btn usage-tracker-sidebar__account-switch-btn",
            isThisSwitching ? "…" : "Switch",
          );
          switchBtn.type = "button";
          switchBtn.disabled = actions.isSwitching;
          switchBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            actions.onSwitch(account.id);
          });
          itemActions.append(switchBtn);
        } else {
          const enableBtn = element(
            "button",
            "usage-tracker-sidebar__account-btn",
            "Enable",
          );
          enableBtn.type = "button";
          enableBtn.title = "Enable this account";
          enableBtn.disabled = actions.isSwitching;
          enableBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            actions.onToggle(account.id, true);
          });
          itemActions.append(enableBtn);
        }

        if (actions.accounts.length > 1) {
          const removeBtn = element(
            "button",
            "usage-tracker-sidebar__account-btn usage-tracker-sidebar__account-remove-btn",
            "×",
          );
          removeBtn.type = "button";
          removeBtn.setAttribute(
            "aria-label",
            `Remove ${account.label} from pool`,
          );
          removeBtn.title = "Remove from pool";
          removeBtn.disabled = actions.isSwitching;
          removeBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            actions.onRemove(account.id);
          });
          itemActions.append(removeBtn);
        }
      }
      item.append(main, itemActions);
      list.append(item);
      const panel = reloginPanel(account.id, relogin);
      if (panel !== null) list.append(panel);
    }
  }

  section.append(list);
  return section;
}

interface PoolResetActions {
  pending: string | null;
  errors: Map<string, string>;
  onReset: (account: PoolAccountUsage, grant: ClaudeResetGrant) => void;
}

/** Per-account usage for a provider whose pool is managed in Account Pooler. */
function poolAccountsSection(
  accounts: readonly PoolAccountUsage[],
  relogin: AccountReloginActions,
  resets: PoolResetActions,
): HTMLDivElement {
  const section = element("div", "usage-tracker-sidebar__accounts");
  const header = element("div", "usage-tracker-sidebar__accounts-header");
  const heading = element("div", "usage-tracker-sidebar__accounts-heading");
  heading.append(
    element("span", undefined, "Pooled Accounts"),
    element("span", "usage-tracker-sidebar__accounts-count", String(accounts.length)),
  );
  header.append(heading);

  const list = element("div", "usage-tracker-sidebar__accounts-list");
  for (const account of accounts) {
    const item = element("div", "usage-tracker-sidebar__account-item");
    item.dataset.enabled = String(account.enabled);
    item.dataset.status = account.status;
    item.dataset.provider = "claude";
    const indicator = element("span", "usage-tracker-sidebar__pool-mark");
    indicator.title = [
      account.fiveHourPercent === null ? null : `${account.fiveHourPercent}% 5h`,
      account.weeklyPercent === null ? null : `${account.weeklyPercent}% weekly`,
      account.status,
    ].filter(Boolean).join(" · ");
    indicator.setAttribute("role", "img");
    indicator.setAttribute("aria-label", indicator.title);
    indicator.append(createDrainableMark("claudeCode", account.fiveHourPercent, account.weeklyPercent, {
      size: 26, strokeWidth: 1.5,
    }));
    item.append(indicator);

    const nameRow = element("div", "usage-tracker-sidebar__account-name-row");
    nameRow.append(element("span", "usage-tracker-sidebar__account-name", account.label));
    nameRow.title = account.label;
    if (!account.enabled) {
      const badge = element("span", "usage-tracker-sidebar__account-badge", "Disabled");
      badge.dataset.disabled = "true";
      nameRow.append(badge);
    }

    const details = element("div", "usage-tracker-sidebar__account-details");
    const meta = element(
      "span",
      "usage-tracker-sidebar__account-meta",
      account.resetsAt === null ? "" : formatResetTime(account.resetsAt),
    );
    if (account.error !== null) meta.title = account.error;
    details.append(nameRow, meta);
    item.append(details);
    const itemActions = element("div", "usage-tracker-sidebar__account-actions");
    const button = reloginButton("claude", account, relogin);
    if (button !== null) itemActions.append(button);
    for (const grant of account.resetGrants ?? []) {
      if (grant.expiresAt !== null && Date.parse(grant.expiresAt) <= Date.now()) continue;
      const label = grant.kind === "fable" ? "Fable reset" : "Standard reset";
      const reset = resetActionButton(
        resets.pending === `${account.id}:${grant.id}` ? "Resetting…" : label,
        "usage-tracker-sidebar__account-btn",
        resets.pending !== null,
        () => resets.onReset(account, grant),
      );
      reset.title = grant.label;
      reset.setAttribute("aria-label", `${label} for ${account.label}: ${grant.label}`);
      const row = element("div", "usage-tracker-sidebar__account-reset");
      row.append(reset);
      if (grant.expiresAt !== null) {
        const remaining = Date.parse(grant.expiresAt) - Date.now();
        const unit = remaining >= 86_400_000 ? "day" : remaining >= 3_600_000 ? "hour" : "minute";
        const count = Math.max(1, Math.ceil(remaining / (unit === "day" ? 86_400_000 : unit === "hour" ? 3_600_000 : 60_000)));
        const expiry = element("span", "usage-tracker-sidebar__reset-expiry",
          `Expires in ${count} ${unit}${count === 1 ? "" : "s"}`);
        expiry.title = new Date(grant.expiresAt).toLocaleString(undefined, { timeZoneName: "short" });
        row.append(expiry);
      }
      itemActions.append(row);
    }
    if (itemActions.childElementCount > 0) item.append(itemActions);
    const resetError = resets.errors.get(account.id);
    if (resetError) {
      const error = element("span", "usage-tracker-sidebar__reset-message", resetError);
      error.setAttribute("role", "alert");
      details.append(error);
    }
    list.append(item);
    const panel = reloginPanel(account.id, relogin);
    if (panel !== null) list.append(panel);
  }

  section.append(header, list);
  return section;
}

function detailsCard(
  provider: ProviderUsage,
  onClose: () => void,
  refresh: HTMLButtonElement,
  resetActions: ResetCardActions,
  relogin: AccountReloginActions,
  poolResets: PoolResetActions,
  accountActions?: CodexAccountCardActions,
): HTMLDivElement {
  const card = element("div", "usage-tracker-sidebar__details");
  card.id = detailsId(provider.id);
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-label", `${provider.name} usage limits`);

  const header = element("div", "usage-tracker-sidebar__details-header");
  const identity = element("div", "usage-tracker-sidebar__details-identity");
  const mark = element("span", "usage-tracker-sidebar__details-mark");
  mark.dataset.provider = provider.id;
  mark.append(providerGlyph(provider.id as SidebarProviderId));

  const viewedAcc =
    provider.id === "codex" && accountActions
      ? (accountActions.viewedAccountId
          ? accountActions.accounts.find(
              (a) => a.id === accountActions.viewedAccountId,
            )
          : undefined) ??
        accountActions.accounts.find(
          (a) => a.id === accountActions.activeAccountId || a.isPrimary,
        )
      : undefined;

  const subtitle =
    provider.id === "codex" && viewedAcc
      ? viewedAcc.label
      : provider.poolAccounts !== undefined && provider.planLabel !== null
        ? provider.planLabel
        : provider.status === "ok"
          ? "Subscription usage"
          : providerStatusLabel(provider.status);

  const title = element("div");
  title.append(
    element("strong", undefined, provider.name),
    element("span", undefined, subtitle),
  );
  identity.append(mark, title);

  const close = element("button", "usage-tracker-sidebar__close");
  close.type = "button";
  close.setAttribute("aria-label", "Close usage details");
  close.append(closeGlyph());
  close.addEventListener("click", onClose);
  // The strip drops its own refresh button on a narrow sidebar, so the card
  // carries one and keeps the action reachable at any width.
  const actions = element("div", "usage-tracker-sidebar__details-actions");
  actions.append(refresh, close);
  header.append(identity, actions);

  const body = element("div", "usage-tracker-sidebar__details-body");

  const windows = element("div", "usage-tracker-sidebar__windows");
  windows.tabIndex = 0;
  windows.setAttribute("role", "region");
  windows.setAttribute("aria-label", `${provider.name} usage windows`);
  const detailRows =
    provider.id === "codex" &&
    viewedAcc &&
    viewedAcc.windows &&
    viewedAcc.windows.length > 0
      ? viewedAcc.windows.map((w) => ({
          label: w.label,
          window: {
            label: w.label,
            usedPercent: w.usedPercent,
            barPercent: w.barPercent,
            resetsAt: w.resetsAt,
            cost: null,
          },
        }))
      : sidebarUsageDetailRows(provider);
  windows.dataset.hasFiveHour = String(
    detailRows.some((row) => row.label === "5-hour limit"),
  );
  windows.append(
    ...detailRows.map(({ label, window }) => detailWindowRow(label, window)),
  );
  body.append(windows);

  if (provider.poolAccounts !== undefined && provider.poolAccounts.length > 0) {
    body.append(poolAccountsSection(provider.poolAccounts, relogin, poolResets));
  }

  if (provider.id === "codex") {
    if (accountActions) {
      body.append(codexAccountsSection(accountActions, relogin));
    }
    body.append(resetSection(provider, resetActions, viewedAcc));
  }

  if (provider.status !== "ok" && provider.message !== null) {
    const message = element(
      "p",
      "usage-tracker-sidebar__message",
      provider.message,
    );
    if (provider.windows.length > 0) message.prepend("Last known values · ");
    body.append(message);
  }

  card.append(header, body);
  return card;
}

function overviewCard(
  items: readonly SidebarUsageOverviewItem[],
  compactLimit: CompactLimitOption,
  onClose: () => void,
  onSelect: (providerId: SidebarProviderId) => void,
  refresh: HTMLButtonElement,
): HTMLDivElement {
  const card = element(
    "div",
    "usage-tracker-sidebar__details usage-tracker-sidebar__overview",
  );
  card.id = OVERVIEW_DETAILS_ID;
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-label", "Agent usage overview");

  const header = element("div", "usage-tracker-sidebar__details-header");
  const identity = element("div", "usage-tracker-sidebar__details-identity");
  const mark = element("span", "usage-tracker-sidebar__details-mark");
  mark.append(summaryGlyph());
  const title = element("div");
  title.append(
    element("strong", undefined, "Agent usage"),
    element("span", undefined, `${items.length} providers`),
  );
  identity.append(mark, title);

  const close = element("button", "usage-tracker-sidebar__close");
  close.type = "button";
  close.setAttribute("aria-label", "Close usage overview");
  close.append(closeGlyph());
  close.addEventListener("click", onClose);
  const actions = element("div", "usage-tracker-sidebar__details-actions");
  actions.append(refresh, close);
  header.append(identity, actions);

  const list = element("div", "usage-tracker-sidebar__overview-list");
  list.setAttribute("role", "region");
  list.setAttribute("aria-label", "Provider usage");
  for (const item of items) {
    const providerId = item.provider.id as SidebarProviderId;
    const row = element("button", "usage-tracker-sidebar__overview-provider");
    row.type = "button";
    row.dataset.provider = providerId;
    row.dataset.status = item.provider.status;
    row.dataset.level = usageLevel(item.selection.window?.usedPercent ?? null);
    row.setAttribute("aria-haspopup", "dialog");
    row.setAttribute("aria-controls", detailsId(providerId));
    row.setAttribute(
      "aria-label",
      sidebarUsagePrimaryAccessibleText(
        item.provider.name,
        compactLimit,
        item.selection,
      ),
    );

    const providerMark = element("span", "usage-tracker-sidebar__details-mark");
    providerMark.dataset.provider = providerId;
    providerMark.append(providerGlyph(providerId));
    const name = element(
      "span",
      "usage-tracker-sidebar__overview-name",
      item.provider.name,
    );
    const reading = element(
      "span",
      "usage-tracker-sidebar__reading",
      sidebarUsagePrimarySelectionSummary(item.selection),
    );
    row.append(providerMark, name, progressRail(item.selection.window), reading);
    row.addEventListener("click", () => onSelect(providerId));
    list.append(row);
  }

  card.append(header, list);
  return card;
}

function visibleSidebarFooterMenu(): HTMLElement | null {
  const footers = Array.from(
    document.querySelectorAll<HTMLElement>('[data-sidebar="footer"]'),
  );
  const footer =
    footers.find((footer) => footer.getClientRects().length > 0) ??
    footers[0] ??
    null;
  return footer?.querySelector<HTMLElement>('[data-sidebar="menu"]') ?? null;
}

export function mountSidebarUsageStrip(signal: AbortSignal): () => void {
  if (typeof document !== "undefined") {
    document
      .querySelectorAll<HTMLElement>(
        `[${ROOT_ATTRIBUTE}], .usage-tracker-sidebar`,
      )
      .forEach((el) => el.remove());
  }
  let root: HTMLLIElement | null = null;
  let lastKnownSnapshot = readCachedSnapshot();
  let currentSnapshot: UsageSnapshot | null = null;
  let enabledProviderIds = readCachedProviderIds();
  let compactLimit = readCachedCompactLimit();
  let selectedProviderId: SidebarProviderId | null = null;
  let isOverviewOpen = false;
  let isLoading = false;
  let isLoadingPreferences = false;
  let lastError: string | null = null;
  let lastLoadedAt = 0;
  let requestController: AbortController | null = null;
  let preferencesRequestController: AbortController | null = null;
  let resetRequestController: AbortController | null = null;
  let resetConfirmation: ResetConfirmation | null = null;
  let resetMessage: ResetMessage | null = null;
  let resetWidgetState: ResetWidgetState | null = null;
  let isPreparingReset = false;
  let isConsumingReset = false;
  let ensureFrame: number | null = null;
  let requestedFocus: SidebarFocusTarget = null;
  let disposed = false;
  let codexAccounts: CodexAccountSummary[] = [];
  let codexActiveAccountId: string | null = null;
  let viewedCodexAccountId: string | null = null;
  let isLoadingCodexAccounts = false;
  let isSwitchingCodexAccount = false;
  let switchingCodexAccountId: string | null = null;
  let codexAccountMessage: { kind: "info" | "success" | "error"; text: string } | null = null;
  let relogin: AccountReloginState | null = null;
  let reloginNotice: AccountReloginNotice | null = null;
  /** Bumped on cancel, restart, and success so stale login responses are ignored. */
  let reloginGeneration = 0;
  let loginPollTimer: number | null = null;
  let resettingClaudeAccount: string | null = null;
  const claudeResetErrors = new Map<string, string>();
  const claudeResetRequestIds = new Map<string, string>();

  async function resetClaudeAccount(account: PoolAccountUsage, grant: ClaudeResetGrant): Promise<void> {
    if (resettingClaudeAccount !== null) return;
    if (!window.confirm(`Use ${grant.label} for ${account.label}? This consumes one reset.`)) return;
    resettingClaudeAccount = `${account.id}:${grant.id}`;
    claudeResetErrors.delete(account.id);
    const key = `${account.id}:${grant.id}`;
    const requestId = claudeResetRequestIds.get(key) ?? crypto.randomUUID();
    claudeResetRequestIds.set(key, requestId);
    render();
    try {
      await callUsageRpc("consumeClaudeReset", { accountId: account.id, grantId: grant.id, requestId });
      claudeResetRequestIds.delete(key);
    } catch (error) {
      claudeResetErrors.set(account.id, error instanceof Error ? error.message : "Reset failed.");
    } finally {
      resettingClaudeAccount = null;
      if (!disposed) await load(true);
    }
  }

  const providerFor = (providerId: SidebarProviderId): ProviderUsage => {
    const base =
      lastKnownSnapshot?.providers.find(
        (provider) => provider.id === providerId,
      ) ??
      emptyProvider(providerId);

    if (providerId === "codex" && codexAccounts.length > 0) {
      const pooledWindows = computePooledCodexWindows(codexAccounts);
      if (pooledWindows.length > 0) {
        const enabledAccounts = codexAccounts.filter((a) => a.enabled);
        const activeAccount = codexAccounts.find(
          (a) => a.id === codexActiveAccountId || a.isPrimary,
        );
        return {
          ...base,
          planLabel:
            enabledAccounts.length > 1
              ? `Pooled (${enabledAccounts.length} accounts)`
              : base.planLabel,
          accountEmail: activeAccount?.email ?? base.accountEmail,
          windows: pooledWindows.map((w) => ({
            label: w.label,
            usedPercent: w.usedPercent,
            barPercent: w.barPercent,
            resetsAt: w.resetsAt,
            cost: null,
          })),
        };
      }
    }
    return base;
  };

  const overviewItems = (): SidebarUsageOverviewItem[] =>
    enabledProviderIds.map((providerId) => {
      const provider = providerFor(providerId);
      return {
        provider,
        selection: selectSidebarUsagePrimary(
          currentSnapshot?.providers.find(
            (candidate) => candidate.id === providerId,
          ),
          provider,
          compactLimit,
        ),
      };
    });

  const refreshButton = (): HTMLButtonElement => {
    const refresh = element("button", "usage-tracker-sidebar__refresh");
    refresh.type = "button";
    refresh.setAttribute("aria-disabled", String(isLoading));
    refresh.dataset.loading = String(isLoading);
    if (lastError !== null) refresh.dataset.error = "true";
    refresh.setAttribute(
      "aria-label",
      isLoading ? "Refreshing agent usage" : "Refresh agent usage",
    );
    refresh.title = lastError ?? "Refresh agent usage";
    refresh.append(refreshGlyph());
    refresh.addEventListener("click", () => void load(true));
    return refresh;
  };

  async function prepareReset(targetAccountId?: string): Promise<void> {
    if (
      selectedProviderId !== "codex" ||
      isPreparingReset ||
      isConsumingReset ||
      disposed
    ) {
      return;
    }

    isPreparingReset = true;
    resetMessage = null;
    render();
    const controller = new AbortController();
    resetRequestController = controller;
    const abortRequest = () => controller.abort();
    signal.addEventListener("abort", abortRequest, { once: true });

    try {
      const result = await callResetRpc<ResetPrepareResult>(
        "prepareReset",
        targetAccountId ? { accountId: targetAccountId } : null,
        controller.signal,
      );
      if (
        result.outcome === "ready" &&
        typeof result.confirmationToken === "string" &&
        result.confirmationToken.length > 0 &&
        typeof result.availableCount === "number" &&
        Number.isSafeInteger(result.availableCount) &&
        result.availableCount > 0 &&
        typeof result.expiresAtMs === "number" &&
        Number.isSafeInteger(result.expiresAtMs)
      ) {
        resetConfirmation = {
          confirmationToken: result.confirmationToken,
          availableCount: result.availableCount,
          expiresAtMs: result.expiresAtMs,
        };
        requestedFocus = { kind: "reset" };
      } else {
        resetConfirmation = null;
        resetMessage = {
          kind: "error",
          text: result.message ?? "Usage reset is unavailable.",
        };
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        resetConfirmation = null;
        resetMessage = {
          kind: "error",
          text:
            error instanceof Error
              ? error.message
              : "Usage reset is unavailable.",
        };
      }
    } finally {
      signal.removeEventListener("abort", abortRequest);
      if (resetRequestController === controller) {
        resetRequestController = null;
      }
      isPreparingReset = false;
      render();
    }
  }

  function cancelResetConfirmation(): void {
    if (isConsumingReset) return;
    resetConfirmation = null;
    resetMessage = null;
    resetWidgetState = null;
    requestedFocus = { kind: "reset" };
    render();
  }

  async function consumeReset(): Promise<void> {
    if (
      selectedProviderId !== "codex" ||
      resetConfirmation === null ||
      isConsumingReset ||
      disposed
    ) {
      return;
    }

    const confirmationToken = resetConfirmation.confirmationToken;
    isConsumingReset = true;
    const viewedAcc = codexAccounts.find(
      (a) => a.id === viewedCodexAccountId || a.isPrimary,
    );
    const targetLabel = viewedAcc?.label ?? "account";
    resetWidgetState = {
      status: "in-progress",
      title: "Resetting usage…",
      detail: `Contacting OpenAI to reset limits for ${targetLabel}…`,
    };
    resetConfirmation = null;
    resetMessage = null;
    render();
    const controller = new AbortController();
    resetRequestController = controller;
    const abortRequest = () => controller.abort();
    signal.addEventListener("abort", abortRequest, { once: true });

    try {
      const result = await callResetRpc<{ outcome: ResetConsumptionOutcome }>(
        "consumeReset",
        { confirmationToken },
        controller.signal,
      );
      resetConfirmation = null;
      switch (result.outcome) {
        case "reset":
          resetWidgetState = {
            status: "success",
            title: "Usage reset successfully!",
            detail: `Weekly usage restored to 0% for ${targetLabel}.`,
          };
          if (viewedAcc) {
            viewedAcc.utilization = 0;
            if (
              typeof viewedAcc.resetCredits === "number" &&
              viewedAcc.resetCredits > 0
            ) {
              viewedAcc.resetCredits -= 1;
            }
            if (viewedAcc.windows) {
              viewedAcc.windows = viewedAcc.windows.map((w) => ({
                ...w,
                usedPercent: 0,
                barPercent: 0,
              }));
            }
          }
          break;
        case "alreadyRedeemed":
          resetWidgetState = {
            status: "info",
            title: "Already applied",
            detail: "Usage reset was already applied to this account.",
          };
          break;
        case "nothingToReset":
          resetWidgetState = {
            status: "info",
            title: "No reset needed",
            detail: "All usage windows are currently within normal limits.",
          };
          break;
        case "noCredit":
          resetWidgetState = {
            status: "error",
            title: "No resets available",
            detail: "No usage reset credits are available for this account.",
          };
          break;
        case "confirmation-expired":
          resetWidgetState = {
            status: "error",
            title: "Confirmation expired",
            detail: "That reset confirmation expired. Click Use a reset again.",
          };
          break;
        case "confirmation-invalid":
          resetWidgetState = {
            status: "error",
            title: "Invalid confirmation",
            detail: "That reset confirmation is no longer valid.",
          };
          break;
      }
      void load();
      void loadCodexAccounts();
    } catch (error) {
      if (!controller.signal.aborted) {
        resetWidgetState = {
          status: "error",
          title: "Reset failed",
          detail:
            error instanceof Error
              ? error.message
              : "Usage reset is unavailable.",
        };
      }
    } finally {
      signal.removeEventListener("abort", abortRequest);
      if (resetRequestController === controller) {
        resetRequestController = null;
      }
      isConsumingReset = false;
      render();
    }
  }

  async function loadCodexAccounts(): Promise<void> {
    if (disposed) return;
    isLoadingCodexAccounts = true;
    try {
      const result = await callUsageRpc<{
        accounts: CodexAccountSummary[];
        activeAccountId: string | null;
        routingEnabled: boolean;
      }>("getCodexAccounts", null, signal);
      codexAccounts = result.accounts;
      codexActiveAccountId = result.activeAccountId;
      if (
        viewedCodexAccountId === null ||
        !codexAccounts.some((a) => a.id === viewedCodexAccountId)
      ) {
        viewedCodexAccountId = codexActiveAccountId;
      }
      // Keep existing accounts on error
    } finally {
      isLoadingCodexAccounts = false;
      render();
    }
  }

  async function handleSwitchCodexAccount(accountId: string): Promise<void> {
    if (isSwitchingCodexAccount || disposed) return;
    isSwitchingCodexAccount = true;
    switchingCodexAccountId = accountId;

    codexActiveAccountId = accountId;
    viewedCodexAccountId = accountId;
    codexAccounts = codexAccounts.map((acc) => ({
      ...acc,
      isPrimary: acc.id === accountId,
      priority: acc.id === accountId ? 1 : 100,
    }));
    const switched = codexAccounts.find((a) => a.id === accountId);
    codexAccountMessage = {
      kind: "success",
      text: `Switched to ${switched?.label ?? "account"}.`,
    };
    render();

    try {
      await callUsageRpc("switchCodexAccount", { accountId }, signal);
      const result = await callUsageRpc<{
        accounts: CodexAccountSummary[];
        activeAccountId: string | null;
      }>("getCodexAccounts", null, signal);
      codexAccounts = result.accounts;
      codexActiveAccountId = result.activeAccountId;
    } catch (error) {
      codexAccountMessage = {
        kind: "error",
        text:
          error instanceof Error ? error.message : "Failed to switch account.",
      };
    } finally {
      isSwitchingCodexAccount = false;
      switchingCodexAccountId = null;
      render();
    }
  }

  async function handleRemoveCodexAccount(accountId: string): Promise<void> {
    if (disposed) return;
    try {
      await callUsageRpc("removeCodexAccount", { accountId }, signal);
      await loadCodexAccounts();
    } catch (error) {
      codexAccountMessage = {
        kind: "error",
        text:
          error instanceof Error ? error.message : "Failed to remove account.",
      };
      render();
    }
  }

  async function handleToggleCodexAccount(
    accountId: string,
    enabled: boolean,
  ): Promise<void> {
    if (disposed) return;
    try {
      await callUsageRpc(
        "toggleCodexAccount",
        { accountId, enabled },
        signal,
      );
      await loadCodexAccounts();
    } catch (error) {
      codexAccountMessage = {
        kind: "error",
        text:
          error instanceof Error ? error.message : "Failed to update account.",
      };
      render();
    }
  }

  function stopLoginPolling(): void {
    if (loginPollTimer === null) return;
    window.clearTimeout(loginPollTimer);
    loginPollTimer = null;
  }

  async function startRelogin(
    provider: ReloginProvider,
    accountId: string,
    label: string,
  ): Promise<void> {
    if (disposed) return;
    stopLoginPolling();
    const generation = ++reloginGeneration;
    const starting: AccountReloginState = {
      provider,
      accountId,
      label,
      sessionId: null,
      url: null,
      userCode: null,
      code: "",
      busy: true,
      error: null,
    };
    relogin = starting;
    reloginNotice = null;
    render();
    try {
      if (provider === "claude") {
        const result = await callUsageRpc<{ sessionId: string; authorizeUrl: string }>(
          "startClaudeLogin",
          { accountId },
          signal,
        );
        if (generation !== reloginGeneration) return;
        relogin = { ...starting, sessionId: result.sessionId, url: result.authorizeUrl, busy: false };
        requestedFocus = { kind: "relogin" };
      } else {
        const result = await callUsageRpc<{
          sessionId: string;
          userCode: string;
          verificationUri: string;
          intervalMs: number;
        }>("startCodexLogin", { accountId }, signal);
        if (generation !== reloginGeneration) return;
        relogin = {
          ...starting,
          sessionId: result.sessionId,
          url: result.verificationUri,
          userCode: result.userCode,
          busy: false,
        };
        requestedFocus = { kind: "relogin" };
        scheduleCodexLoginPoll(generation, result.sessionId, result.intervalMs);
      }
    } catch (error) {
      if (generation !== reloginGeneration || signal.aborted) return;
      relogin = {
        ...starting,
        busy: false,
        error: error instanceof Error ? error.message : "Sign-in could not start.",
      };
    }
    render();
  }

  function scheduleCodexLoginPoll(
    generation: number,
    sessionId: string,
    intervalMs: number,
  ): void {
    loginPollTimer = window.setTimeout(async () => {
      loginPollTimer = null;
      if (disposed || generation !== reloginGeneration) return;
      const result = await callUsageRpc<{
        status: "pending" | "complete" | "failed";
        error?: string;
      }>("pollCodexLogin", { sessionId }, signal).catch((error: unknown) => ({
        status: "failed" as const,
        error: error instanceof Error ? error.message : undefined,
      }));
      const state = relogin;
      if (disposed || generation !== reloginGeneration || state === null) return;
      if (result.status === "complete") {
        finishRelogin(state);
      } else if (result.status === "failed") {
        relogin = { ...state, error: result.error ?? "Sign-in failed." };
        render();
      } else {
        scheduleCodexLoginPoll(generation, sessionId, intervalMs);
      }
    }, Math.max(intervalMs, 1_000));
  }

  async function completeClaudeRelogin(): Promise<void> {
    const state = relogin;
    if (state === null || state.provider !== "claude" || state.sessionId === null || state.busy) {
      return;
    }
    const code = state.code.trim();
    if (code.length === 0) {
      relogin = { ...state, error: "Paste the code from the Claude page first." };
      requestedFocus = { kind: "relogin" };
      render();
      return;
    }
    const generation = reloginGeneration;
    relogin = { ...state, busy: true, error: null };
    render();
    try {
      await callUsageRpc("completeClaudeLogin", { sessionId: state.sessionId, code }, signal);
      if (generation !== reloginGeneration) return;
      finishRelogin(state);
    } catch (error) {
      if (generation !== reloginGeneration || signal.aborted) return;
      relogin = {
        ...state,
        busy: false,
        error: error instanceof Error ? error.message : "Sign-in failed.",
      };
      requestedFocus = { kind: "relogin" };
      render();
    }
  }

  function finishRelogin(state: AccountReloginState): void {
    stopLoginPolling();
    reloginGeneration += 1;
    relogin = null;
    reloginNotice = { accountId: state.accountId, text: `Signed in again as ${state.label}.` };
    render();
    void load();
    if (state.provider === "codex") void loadCodexAccounts();
  }

  function cancelRelogin(): void {
    stopLoginPolling();
    reloginGeneration += 1;
    relogin = null;
    render();
  }

  const render = (): void => {
    if (root === null) return;
    const focusTarget = requestedFocus ?? activeSidebarFocusTarget(root);
    requestedFocus = null;
    const previousDialog = root.querySelector<HTMLElement>(
      ".usage-tracker-sidebar__details",
    );
    const previousBody = root.querySelector<HTMLElement>(
      ".usage-tracker-sidebar__details-body",
    );
    const previousWindows = root.querySelector<HTMLElement>(
      ".usage-tracker-sidebar__windows",
    );
    const previousScrollTop =
      selectedProviderId !== null &&
      previousDialog?.id === detailsId(selectedProviderId)
        ? (previousBody?.scrollTop ?? previousWindows?.scrollTop ?? 0)
        : 0;
    root.dataset.providerCount = String(enabledProviderIds.length);
    root.hidden = enabledProviderIds.length === 0;
    if (enabledProviderIds.length === 0) {
      root.replaceChildren();
      return;
    }
    const items = overviewItems();
    const content: Node[] = [];

    if (selectedProviderId !== null) {
      const providerId = selectedProviderId;
      content.push(
        detailsCard(
          providerFor(providerId),
          () => {
            selectedProviderId = null;
            resetConfirmation = null;
            resetMessage = null;
            resetWidgetState = null;
            codexAccountMessage = null;
            reloginNotice = null;
            requestedFocus = { kind: "provider", providerId };
            render();
          },
          refreshButton(),
          {
            confirmation: resetConfirmation,
            message: resetMessage,
            widget: resetWidgetState,
            isPreparing: isPreparingReset,
            isConsuming: isConsumingReset,
            onPrepare: (targetAccountId) => void prepareReset(targetAccountId),
            onCancel: cancelResetConfirmation,
            onConsume: () => void consumeReset(),
            onDismissWidget: () => {
              resetWidgetState = null;
              render();
            },
          },
          {
            state: relogin,
            notice: reloginNotice,
            onStart: (provider, accountId, label) =>
              void startRelogin(provider, accountId, label),
            onCodeInput: (code) => {
              // No re-render: the input already shows the text and keeps its caret.
              if (relogin !== null) relogin = { ...relogin, code, error: null };
            },
            onComplete: () => void completeClaudeRelogin(),
            onCancel: cancelRelogin,
          },
          {
            pending: resettingClaudeAccount,
            errors: claudeResetErrors,
            onReset: (account, grant) => void resetClaudeAccount(account, grant),
          },
          {
            accounts: codexAccounts,
            activeAccountId: codexActiveAccountId,
            viewedAccountId: viewedCodexAccountId,
            isLoading: isLoadingCodexAccounts,
            isSwitching: isSwitchingCodexAccount,
            switchingAccountId: switchingCodexAccountId,
            message: codexAccountMessage,
            onSelect: (id) => {
              viewedCodexAccountId = id;
              resetConfirmation = null;
              resetMessage = null;
              resetWidgetState = null;
              render();
            },
            onSwitch: (id) => void handleSwitchCodexAccount(id),
            onToggle: (id, enabled) => void handleToggleCodexAccount(id, enabled),
            onRemove: (id) => void handleRemoveCodexAccount(id),
          },
        ),
      );
    } else if (isOverviewOpen && items.length > 2) {
      content.push(
        overviewCard(
          items,
          compactLimit,
          () => {
            isOverviewOpen = false;
            requestedFocus = { kind: "summary" };
            render();
          },
          (providerId) => {
            selectedProviderId = providerId;
            resetConfirmation = null;
            resetMessage = null;
            codexAccountMessage = null;

            if (selectedProviderId === "codex") {
              void loadCodexAccounts();
            }
            requestedFocus = { kind: "close" };
            render();
          },
          refreshButton(),
        ),
      );
    }

    const strip = element("div", "usage-tracker-sidebar__strip");
    strip.dataset.providerCount = String(enabledProviderIds.length);
    strip.setAttribute("role", "group");
    strip.setAttribute("aria-label", "Agent usage limits");

    if (items.length > 2) {
      const highest = highestSidebarUsagePrimary(items);
      const additionalCount = items.length - 1;
      const primarySummary =
        highest === null
          ? "—%"
          : sidebarUsagePrimarySelectionSummary(highest.selection);
      const overviewIsVisible = isOverviewOpen && selectedProviderId === null;
      const action = overviewIsVisible ? "Close" : "Open";
      const accessibleText =
        highest === null
          ? `Agent usage overview: no usage window is available across ${items.length} providers. ${action} usage overview.`
          : `Agent usage overview: highest is ${highest.provider.name} ${primarySummary}; ${additionalCount} additional provider${additionalCount === 1 ? "" : "s"}. ${action} usage overview.`;
      const summary = element("button", "usage-tracker-sidebar__summary");
      summary.type = "button";
      summary.dataset.level = usageLevel(
        highest?.selection.window?.usedPercent ?? null,
      );
      summary.setAttribute("aria-haspopup", "dialog");
      summary.setAttribute("aria-controls", OVERVIEW_DETAILS_ID);
      summary.setAttribute("aria-expanded", String(overviewIsVisible));
      summary.setAttribute("aria-label", accessibleText);
      summary.title = accessibleText;

      const mark = element("span", "usage-tracker-sidebar__summary-mark");
      if (highest === null) {
        mark.append(summaryGlyph());
      } else {
        const providerId = highest.provider.id as SidebarProviderId;
        mark.dataset.provider = providerId;
        mark.append(providerGlyph(providerId));
      }
      summary.append(
        mark,
        element(
          "span",
          "usage-tracker-sidebar__reading",
          isLoading && lastKnownSnapshot === null ? "…" : primarySummary,
        ),
        element(
          "span",
          "usage-tracker-sidebar__summary-count",
          `+${additionalCount}`,
        ),
      );
      summary.addEventListener("click", () => {
        isOverviewOpen = !overviewIsVisible;
        requestedFocus = isOverviewOpen
          ? { kind: "close" }
          : { kind: "summary" };
        render();
      });
      strip.append(summary);
    } else {
      for (const item of items) {
        const providerId = item.provider.id as SidebarProviderId;
        const provider = item.provider;
        const primary = item.selection;
        const windows = sidebarUsageWindows(provider);
        const fiveHourPercent = windows.fiveHour?.usedPercent ?? null;
        const weeklyPercent = windows.weekly?.usedPercent ?? null;

        const fiveHourText = windows.fiveHour
          ? `5-hour limit: ${Math.round(windows.fiveHour.usedPercent)}% used`
          : "5-hour limit: none";
        const weeklyText = windows.weekly
          ? `Weekly limit: ${Math.round(windows.weekly.usedPercent)}% used (${Math.round(Math.max(0, 100 - windows.weekly.usedPercent))}% remaining)`
          : "Weekly limit: none";
        const accessibleText = `${provider.name} — ${weeklyText}, ${fiveHourText}. Click to view details.`;

        const button = element("button", "usage-tracker-sidebar__provider");
        button.type = "button";
        button.dataset.provider = providerId;
        button.dataset.status = provider.status;
        button.dataset.level = usageLevel(primary.window?.usedPercent ?? null);
        button.setAttribute("aria-haspopup", "dialog");
        button.setAttribute("aria-controls", detailsId(providerId));
        button.setAttribute(
          "aria-expanded",
          String(selectedProviderId === providerId),
        );
        button.setAttribute("aria-label", accessibleText);
        button.title = accessibleText;

        const mark = element("span", "usage-tracker-sidebar__mark");
        mark.append(
          createDrainableMark(providerId, fiveHourPercent, weeklyPercent, {
            size: 28,
            strokeWidth: 2,
          }),
        );
        button.append(mark);
        button.addEventListener("click", () => {
          if (isConsumingReset) return;
          isOverviewOpen = false;
          const isClosing = selectedProviderId === providerId;
          selectedProviderId = isClosing ? null : providerId;
          resetConfirmation = null;
          resetMessage = null;
          codexAccountMessage = null;

          if (selectedProviderId === "codex") {
            void loadCodexAccounts();
          }
          requestedFocus = isClosing
            ? { kind: "provider", providerId }
            : { kind: "close" };
          render();
        });
        strip.append(button);
      }
    }

    strip.append(refreshButton());
    content.push(strip);
    root.replaceChildren(...content);
    const nextBody = root.querySelector<HTMLElement>(
      ".usage-tracker-sidebar__details-body",
    );
    if (nextBody !== null) nextBody.scrollTop = previousScrollTop;
    const nextWindows = root.querySelector<HTMLElement>(
      ".usage-tracker-sidebar__windows",
    );
    if (nextWindows !== null) nextWindows.scrollTop = previousScrollTop;
    if (focusTarget !== null) focusSidebarTarget(root, focusTarget);
  };

  const ensureMounted = (): void => {
    if (disposed) return;
    const footerMenu = visibleSidebarFooterMenu();
    if (footerMenu === null) {
      root?.remove();
      root = null;
      return;
    }

    if (typeof document !== "undefined") {
      const duplicates = document.querySelectorAll<HTMLElement>(
        `[${ROOT_ATTRIBUTE}], .usage-tracker-sidebar`,
      );
      for (const el of duplicates) {
        if (el !== root) {
          el.remove();
        }
      }
    }

    if (root !== null && root.parentElement === footerMenu) return;
    root?.remove();
    root = element("li", "usage-tracker-sidebar");
    root.setAttribute(ROOT_ATTRIBUTE, "");
    root.setAttribute("data-sidebar", "menu-item");
    footerMenu.append(root);
    render();
  };

  const scheduleEnsureMounted = (): void => {
    if (ensureFrame !== null || disposed) return;
    ensureFrame = requestAnimationFrame(() => {
      ensureFrame = null;
      ensureMounted();
    });
  };

  /** `refresh` re-reads pooled Claude usage upstream instead of the pool's last observation. */
  const load = async (refresh = false): Promise<void> => {
    if (isLoading || disposed) return;
    isLoading = true;
    lastError = null;
    render();
    requestController = new AbortController();
    const abortRequest = () => requestController?.abort();
    signal.addEventListener("abort", abortRequest, { once: true });

    try {
      const response = await fetch(
        "/api/v1/plugins/usage-tracker/rpc/getUsage",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ threadId: null, refresh }),
          credentials: "same-origin",
          signal: requestController.signal,
        },
      );
      const payload = (await response.json()) as RpcEnvelope<UsageSnapshot>;
      if (!response.ok || !payload.ok || payload.result === undefined) {
        throw new Error(payload.error?.message ?? "Usage is unavailable.");
      }
      currentSnapshot = payload.result;
      lastKnownSnapshot = mergeSnapshot(currentSnapshot, lastKnownSnapshot);
      cacheSnapshot(lastKnownSnapshot);
      lastLoadedAt = Date.now();
    } catch (error) {
      if (!requestController.signal.aborted) {
        lastError = error instanceof Error ? error.message : "Usage is unavailable.";
      }
    } finally {
      signal.removeEventListener("abort", abortRequest);
      requestController = null;
      isLoading = false;
      render();
    }
  };

  const syncPreferences = async (): Promise<void> => {
    if (isLoadingPreferences || disposed) return;
    isLoadingPreferences = true;
    preferencesRequestController = new AbortController();
    const abortRequest = () => preferencesRequestController?.abort();
    signal.addEventListener("abort", abortRequest, { once: true });

    try {
      const response = await fetch(
        "/api/v1/plugins/usage-tracker/rpc/getPreferences",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "null",
          credentials: "same-origin",
          signal: preferencesRequestController.signal,
        },
      );
      const payload = (await response.json()) as RpcEnvelope<PreferencesResult>;
      if (!response.ok || !payload.ok || payload.result === undefined) return;

      const nextProviderIds = SIDEBAR_PROVIDER_IDS.filter((providerId) =>
        payload.result?.enabledProviderIds.includes(providerId),
      );
      const nextCompactLimit = normalizeCompactLimitOption(
        payload.result.compactLimit,
      );
      const newlyEnabled = nextProviderIds.some(
        (providerId) => !enabledProviderIds.includes(providerId),
      );
      const changed =
        nextCompactLimit !== compactLimit ||
        nextProviderIds.length !== enabledProviderIds.length ||
        nextProviderIds.some(
          (providerId, index) => providerId !== enabledProviderIds[index],
        );
      if (!changed) return;

      enabledProviderIds = nextProviderIds;
      compactLimit = nextCompactLimit;
      if (enabledProviderIds.length <= 2) isOverviewOpen = false;
      if (
        selectedProviderId !== null &&
        !enabledProviderIds.includes(selectedProviderId)
      ) {
        selectedProviderId = null;
        resetConfirmation = null;
        resetMessage = null;
        requestedFocus =
          enabledProviderIds.length > 2
            ? { kind: "summary" }
            : { kind: "refresh" };
      }
      cacheProviderIds(enabledProviderIds);
      cacheCompactLimit(compactLimit);
      render();
      if (newlyEnabled) void load();
    } catch {
      // Keep the last-known preference while the local server reconnects.
    } finally {
      signal.removeEventListener("abort", abortRequest);
      preferencesRequestController = null;
      isLoadingPreferences = false;
    }
  };

  const observer = new MutationObserver(scheduleEnsureMounted);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  ensureMounted();
  void load();
  void syncPreferences();

  const refreshInterval = window.setInterval(() => void load(), AUTO_REFRESH_MS);
  const preferencesRefreshInterval = window.setInterval(
    () => void syncPreferences(),
    PREFERENCES_REFRESH_MS,
  );
  const refreshIfStale = (): void => {
    void syncPreferences();
    if (Date.now() - lastLoadedAt > 60_000) void load();
  };
  window.addEventListener("focus", refreshIfStale, { signal });
  document.addEventListener(
    "visibilitychange",
    () => {
      if (!document.hidden) refreshIfStale();
    },
    { signal },
  );
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (
        (selectedProviderId !== null || isOverviewOpen) &&
        root !== null &&
        event.target instanceof Node &&
        !root.contains(event.target)
      ) {
        selectedProviderId = null;
        isOverviewOpen = false;
        resetConfirmation = null;
        resetMessage = null;
        render();
      }
    },
    { signal },
  );
  window.addEventListener(
    "keydown",
    (event) => {
      const active = document.activeElement;
      const belongsToUsageTracker =
        root !== null &&
        ((event.target instanceof Node && root.contains(event.target)) ||
          (active instanceof Node && root.contains(active)));
      if (
        event.key === "Escape" &&
        (selectedProviderId !== null || isOverviewOpen) &&
        belongsToUsageTracker
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (selectedProviderId !== null) {
          const providerId = selectedProviderId;
          selectedProviderId = null;
          resetConfirmation = null;
          resetMessage = null;
          requestedFocus = { kind: "provider", providerId };
        } else {
          isOverviewOpen = false;
          requestedFocus = { kind: "summary" };
        }
        render();
      }
    },
    { capture: true, signal },
  );

  return () => {
    if (disposed) return;
    disposed = true;
    observer.disconnect();
    if (ensureFrame !== null) cancelAnimationFrame(ensureFrame);
    window.clearInterval(refreshInterval);
    window.clearInterval(preferencesRefreshInterval);
    requestController?.abort();
    preferencesRequestController?.abort();
    resetRequestController?.abort();
    stopLoginPolling();
    root?.remove();
    root = null;
  };
}
