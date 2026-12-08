# Changelog

## Pooled Usage 0.1.0

- Publish an independently maintained derivative with its own plugin ID, UI namespace, cache keys, and RPC routes.
- Add per-account Claude usage marks, neutral Standard reset and Fable reset buttons, and grant expirations.
- Retain the upstream MIT license and provider integrations; document OAuth access and Account Pooler requirements.
- Update SDK compatibility and correct strict TypeScript declarations.

## Upstream and local development history

## 0.1.8 - 2026-09-04

- Preserve the v0.1.6 provider set (Codex, Claude Code, Cursor, Grok, and OpenCode) and add Google Antigravity quota tracking as an opt-in provider.
- Discover `agy` from PATH and supported macOS fallback locations, use the official Antigravity mark, and show all Antigravity quota groups.

All notable changes to Usage Tracker are documented here.

## Unreleased

### Added

- Show per-account Claude usage marks beside account names, retaining the quota reset date below. Offer separate neutral Standard reset and Fable reset buttons on the right, with each grant's expiry underneath; unavailable reset types take no space. Recheck the selected grant before consuming it and refresh usage afterward.
- Offer **Sign in again** on pooled Claude and Codex accounts in error
  (e.g. a rejected OAuth refresh token). It renews the Account Pooler login in
  place: Claude opens the sign-in page and takes the pasted code, Codex shows
  the device code and waits for approval. The account's error is shown on hover.
- Show the whole Account Pooler Claude pool when Claude routing is on:
  limits average every enabled pooled Claude account, and the details list
  each account's five-hour and weekly usage.
- Fall back to the omp (oh-my-pi) Claude subscription login in
  `~/.omp/agent/agent.db` when BB reports Claude Code as signed out or
  expired. The access token is read-only and never refreshed, so omp keeps
  sole ownership of its rotating refresh token.

### Fixed

- The refresh button now asks the Account Pooler to re-read every enabled
  pooled Claude account's usage from Anthropic before showing it, so a limit
  reset shows up at once instead of after the pool's next five-minute poll.
- Read pooled Claude usage from the Account Pooler's `limitWindows`
  (300-minute and weekly windows) instead of the retired
  `fiveHourUtilization`/`sevenDayUtilization` fields, which are always null,
  so each pooled account shows its usage again instead of "No usage
  reported". A stored window whose reset time has passed counts as empty.

### Changed

- Enlarge the ringed sidebar provider mark and give the five-hour ring
  visible space around the icon.
- Drain the Claude mark by surface area instead of height, so its weekly
  fill matches reported usage (a 15% height cut previously drained only
  ~8% of the starburst).

## 0.1.6 - 2026-09-02

### Added

- Show Grok and OpenCode usage with independent settings, provider details,
  and their BB provider marks.
- Summarize larger provider sets with the highest usage and a `+N` count, with
  a click-open provider overview, and color usage yellow from 80% and red from
  95%.
- Show available Codex usage resets in expanded details with an explicit
  confirmation before any reset is consumed.

### Fixed

- Omit the five-hour row for Codex Pro accounts that do not report that
  limit, and let the weekly row use the full details-card width.

## 0.1.5 - 2026-08-31

### Fixed

- Keep the sidebar footer strip on one row at narrow widths, let compact
  progress rails yield before provider marks and readings, and keep refresh
  available from the responsive details card.
- Size and stack the details card from the live sidebar footer so its content
  remains visible when the sidebar is resized to its minimum width.

## 0.1.4 - 2026-08-28

### Changed

- Consolidated the Git patch release on the merged provider-key,
  compact-limit, additional-window, and provider-local failure behavior.

## 0.1.3 - 2026-08-27

### Added

- A Compact limit setting chooses whether the collapsed percentage and
  progress bar show weekly or five-hour usage. Weekly is the default.
  Contributed by [Stephen Dolan (@stephendolan)](https://github.com/stephendolan).

### Fixed

- Read the current BB provider keys for Claude Code and Cursor while preserving
  compatibility with legacy keys, and isolate an omitted provider instead of
  failing the complete usage snapshot.
- Show and retain every additional provider usage window after the canonical
  five-hour and weekly rows, with responsive scrolling, accessible focus, and
  reliable close, refresh, and Escape behavior.

## 0.1.2 - 2026-08-17

### Changed

- Migrated development types to the pinned `@get-bb/plugin-sdk` development
  dependency and raised the minimum BB version to 0.38.

## 0.1.1 - 2026-08-12

### Added

- Independent settings for showing or hiding Claude Code and Codex usage in
  the sidebar footer. Both providers remain enabled by default.

### Changed

- Provider visibility updates live after settings are saved, and the compact
  strip adapts its layout when only one provider is enabled.
- A single enabled provider now forms a compact right-aligned group with its
  refresh control, rather than retaining the full two-provider width.
- Disabling both providers hides the Usage Tracker sidebar row.

## 0.1.0 - 2026-08-11

### Added

- Initial release with compact Claude Code and Codex five-hour and weekly
  usage limits, expandable reset details, manual refresh, and last-known value
  retention.
