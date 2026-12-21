# Repeating job versions

## Storage and inspection

- [x] T001 [US1] Persist definitions locally in client/src/core/configuration.ts and client/src/shared/configuration.ts.
- [x] T002 [US1] Expose history in client/src/core/product-shortcuts.ts and command help. Test retrieval, no-ops, restart and deletion in client/test/shortcut-persistence.test.ts.

## Publication

- [x] T003 [US2] Capture version on admission in client/src/main/shortcut-runs.ts and client/src/shared/shortcut-runs.ts. Test channel payloads and restart in client/test/shortcut-runs.test.ts.

## Verification

- [x] T004 Run client checks and review the diff against docs/ux/cron-versions.md.
