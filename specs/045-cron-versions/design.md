# Repeating job versions

2026-12-21 · [Specification](spec.md) · Ready for review

## Scope and artifacts

[Operator and channel behavior](../../docs/ux/cron-versions.md) covers US1 and US2. No layout changes or prototype. The terminal and channel clients handle focus, keyboard and scrolling.

## Decisions and requirement coverage

US1 / FR1–2. Read ordered snapshots by ID, with no additional prompts during edits. Verify identical saves, pause, restart and deletion.
US2 / FR3. Put the number first so truncated titles retain it. Verify both message fields after an in-flight change.

## Review and planning handoff

Verify through recorded publications and CLI output. No GeckIt renderer changes. Live channel clients remain unverified. Keep history local and out of channel text. No open decisions.
