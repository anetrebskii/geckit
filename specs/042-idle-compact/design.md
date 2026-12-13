# Design: idle compaction
2026-12-13 · [Spec](spec.md) · Ready for review

US1 and US2 use the [General setting and chat footer](../../docs/ux/idle-compact.md) with [interactive layout](../../docs/design/idle-compact.html). No new board controls. Chrome review at 1352 × 708 used the actual footer and app CSS with a mock desktop transport. The 500px-wide footer counted down in light and dark themes without horizontal overflow. Skip removed the warning and preserved the draft. Full Electron integration, keyboard-only use and a live paid call remain unverified.

Performance review found no new list work. One memoized countdown mounts for the open chat, updates its own state once per second and clears its interval on unmount. No per-card clock or board animation. The service only pushes countdown changes at transitions. No phone layout changes.

Status bar revision. Cache estimates sit between Context and Compact. The existing minute tick refreshes the estimate. Only the two-minute warning uses seconds. At 1352 × 674 in Chrome, the actual TalkStatus component with synthetic sessions fit at 990px and wrapped at 370px without horizontal overflow. Skip restored the eight-minute estimate in dark mode. All providers now share the same one-hour estimate.
