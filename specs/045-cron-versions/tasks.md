# Repeating job versions

## Storage and inspection

- [x] T001 [US1] Persist definitions locally in client/src/core/configuration.ts and client/src/shared/configuration.ts.
- [x] T002 [US1] Expose history in client/src/core/product-shortcuts.ts and command help. Test retrieval, no-ops, restart and deletion in client/test/shortcut-persistence.test.ts.

## Publication

- [x] T003 [US2] Capture version on admission in client/src/main/shortcut-runs.ts and client/src/shared/shortcut-runs.ts. Test channel payloads and restart in client/test/shortcut-runs.test.ts.

## Verification

- [x] T004 Run client checks and review the diff against docs/ux/cron-versions.md.
- [x] T005 [US1] Show the saved version in client/src/renderer/src/chat/PromptEditor.tsx and PhoneShortcutSheet.tsx and verify the host data and browser fixture.
- [x] T006 [P] [US3] Wire shortcuts:history in client/src/core/application.ts, client/src/main/index.ts and desktop and phone transports.
- [x] T007 [P] [US3] Compare saved fields in client/src/shared/shortcut-changes.ts with tests.
- [x] T008 [US3] Build the dialog in client/src/renderer/src/chat/ShortcutHistory.tsx and exercise it in the desktop and phone fixture.
- [x] T009 [US3] Show inline edits in client/src/renderer/src/chat/ShortcutHistory.tsx and test exact reconstruction and rendering.
- [x] T010 [US1–3] Extend storage, history, CLI guidance and channel version labels to manual shortcuts. Verify one-time prompts stay unversioned.
