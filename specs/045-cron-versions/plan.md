# Implementation plan — Repeating job versions

Follow [design](design.md) and [UX](../../docs/ux/cron-versions.md). Use the Node service and existing TypeScript contracts. Extend local configuration storage to record normalized definitions, compare by value and expose history by ID. Capture the number on ShortcutRun before asynchronous dispatch. Prefix the common publication payload. Preserve channel transport and stored result behavior.

## Constitution check

Host owns persistence. No provider, dependency, style, credential or portable configuration change. Verify offline with Vitest, lint and typecheck. Keep changes in the requested shared checkout without switching branches under concurrent edits.

## History UI

Expose shortcutVersions by job ID through the desktop and phone service transports. Request it only when History opens. Compare adjacent definitions in a pure function. Keep old prompts within the selected history dialog. Reuse shared design tokens. Use parallel implementation for independent transport and comparison work.

Use the existing version store, renderer and run capture for manual shortcuts. Test a manual edit across restart, plus the one-time exclusion and legacy results. Keep previously admitted manual runs without a recorded version unlabelled.
