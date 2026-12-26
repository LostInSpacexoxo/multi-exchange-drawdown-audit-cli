# Multi-exchange drawdown audit v0.1.0

## Goal
Deliver a typed ESM library and CLI to compare rolling OHLCV risk across ten Siebly SDKs and preview or explicitly submit protective orders.

## Decisions
- Normalize closed candles to UTC milliseconds, align shared observations for comparisons and use close returns with a zero downside target. Provide deterministic generated fixtures.
- Default to one trailing window. Allow audit and compare to slide a shorter window through the lookback and recompute peaks, durations and cross-venue spreads at each step.
- Use spot sell stops where supported and reduce-only derivatives protection on derivatives markets. Use native SDK signing and preserve attribution. Make payloads inspectable offline.
- Require explicit live intent and venue environment credentials for mutations. Serialize local journal updates, reserve capacity before submission and fail closed on ambiguous outcomes. Allow cancellation by journal ownership only.
- Publish compiled code and declarations with MIT documentation. Keep live public-data tests separately gated.

## Acceptance criteria
All six commands work in dry mode, including fixture audits and safe table, JSON and CSV reports. Each venue has typed data and protection adapters. Enforce per-order, session, UTC day and open-order limits. Document metric definitions, attribution, limitations, installation and examples.

## Test plan
Check known series, gaps, formatting, CLI defaults, caps and journal failure cases offline. Exercise all ten real SDK signers through intercepted requests and check native attribution. Run typecheck, build, lint, offline tests, the negative live gate and clean tarball installation with CLI and ESM smoke tests. Do not contact production.
