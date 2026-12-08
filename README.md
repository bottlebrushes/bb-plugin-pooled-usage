# Pooled Usage for BB

Provider limits and Account Pooler account usage in BB's sidebar footer.

## Features

- Claude Code, Codex, Cursor, Grok, OpenCode, and optional Antigravity quota readings.
- Per-account Claude usage indicators, using the same Claude mark as the main widget.
- Quota reset times below account names.
- Separate neutral **Standard reset** and **Fable reset** buttons when Anthropic reports a usable grant, with expiry below each button.
- Confirmation before consuming a reset; availability is checked again on the server.
- Codex pooled-account controls, reset credits, and account re-login flows.
- Automatic refresh, manual refresh, and last-known usage during temporary errors.

## Requirements

BB 0.49.0 or newer with Plugin SDK 0.6.132 or newer. Install and sign in to the provider CLIs you want to monitor. Provider subscriptions, usage limits, and reset eligibility are managed by the providers; this plugin does not supply credits.

Pooled-account features require BB's bundled Account Pooler on the same server. Account reset support uses provider APIs that can change without notice. Antigravity requires its separately installed `agy` CLI.

## Install

```sh
bb plugin install git:https://github.com/bottlebrushes/bb-plugin-pooled-usage.git@^0.1.0
```

Configure providers under **Settings → Plugins → Pooled Usage**. Disable Usage Tracker if it is also installed to avoid duplicate sidebar indicators.

The public plugin uses its own `pooled-usage` ID, RPC routes, browser cache keys, and CSS namespace. It does not import settings from Usage Tracker.

## Use

Open a provider indicator to see its limits and accounts. Hover a Claude account indicator for numeric usage and status. Hover a reset expiration for the exact local date and time.

Select **Standard reset** or **Fable reset** to review a confirmation naming the account and grant. Canceling consumes nothing. An unavailable reset type has no button or expiration placeholder.

Use the refresh control to re-read usage. The plugin also refreshes periodically. If an account needs authentication, use **Sign in again**.

## Data and trust

This is a trusted BB plugin with server and frontend code. It reads BB usage data and Account Pooler account metadata. For pooled reset availability and redemption it reads the corresponding Account Pooler OAuth token files on the BB server and sends authenticated requests directly to Anthropic or OpenAI. Tokens are not sent to the frontend.

Claude token rotation remains owned by Account Pooler. The inherited Codex reset implementation can refresh and update its local pooled token file. Claude usage can also read an existing omp login when BB has no usable Claude session; it does not refresh omp tokens.

The browser caches account labels and last-known usage in local storage. No analytics or plugin-operated remote service is added. Only install plugins from sources you trust.

## Development

Requires Node.js with TypeScript stripping support, npm, and an installed BB CLI.

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
npm run build
```

For a live development loop, install this directory and run `npm run dev`.

## Attribution

Derived from [Usage Tracker by Mateo Cerquetella](https://github.com/MateoCerquetella/bb-plugins/tree/main/plugins/usage-tracker), with the original MIT license retained. The compact-limit preference was contributed by [Stephen Dolan](https://github.com/stephendolan). See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) for provider artwork and dependency notices.

This is an independently maintained derivative, not an official Anthropic, OpenAI, or BB product.
