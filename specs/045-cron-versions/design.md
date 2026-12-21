# Repeating job versions

2026-12-21 · [Specification](spec.md) · Ready for review

## Scope and artifacts

[Operator and channel behavior](../../docs/ux/cron-versions.md) covers US1 and US2. The version fits in the existing title row on desktop and Name label on phone. The terminal and channel clients handle focus, keyboard and scrolling.

## Decisions and requirement coverage

US1 / FR1–2. Read ordered snapshots by ID, with no additional prompts during edits. Verify identical saves, pause, restart and deletion.
US2 / FR3. Put the number first so truncated titles retain it. Verify both message fields after an in-flight change.

## Review and planning handoff

Verify through recorded publications and CLI output. The editor reuses the existing shortcut chip for the saved version. Preview the real editor in the [shortcut fixture](../../client/test/browser/shortcut-employees/README.md). Live channel clients remain unverified. Keep history local and out of channel text. No open decisions.

## Editor verification

FR4. The real editors showed v12 in the GeckIt test browser in light and dark themes at desktop size and 390 × 844 phone size. Editing the desktop name left v12 alongside Unsaved changes. The host persistence test covers advancement, failed saves, restart and removal. The badge uses existing styles and reads one version by ID without a network request.

The desktop light and 390 × 844 dark phone list previews showed v1, v3 and v12. The older host fixture showed “Version unavailable” in the dark desktop editor. Each row reads a number by ID, with no sorting, history reads or additional requests.

## US3 / FR5

[Version history](../../docs/ux/cron-versions.md#history) opens from the existing title area. The [interactive preview](../../docs/design/cron-versions.md) uses the real editor, dialog and application styles with local sample versions. Use the same controls on desktop and phone.

FR5 verification. Service and phone tests cover history lookup. Static rendering tests verify the newest entry is open, initial and empty states, and previous and saved prompt values. The list memoizes revisions, uses a shared date formatter and renders detailed values only for expanded entries. Desktop and phone history previews opened, but the GeckIt Browser bridge timed out before interaction. Layout, focus restoration, scrolling and interactive timing remain unverified.

## Inline edits

Follow Notula’s reading view for FR5. Each changed field is one passage. Use semantic deletion and insertion marks with distinct text decorations. The initial version stays plain. Test the [shared preview](../../docs/design/cron-versions.md) with a prompt containing multiple edits, line breaks and unchanged context.

Static rendering tests confirm inline replacements, one copy of unchanged text and plain initial fields. Reconstruction tests cover Unicode, whitespace and distant edits around 2,000 unchanged lines. The comparison runs only for expanded entries. After 256 token edits, the search falls back to marking the changed middle as one replacement, keeping the common beginning and end. The GeckIt Browser bridge timed out after 70 seconds during the inline preview check.

Manual shortcuts reuse the [same editor and preview](../../docs/design/cron-versions.md) and [History dialog](../../docs/ux/cron-versions.md#history). Only a saved shortcut or repeating job shows the controls. Older hosts keep the existing unavailable state.

Static rendering checks cover the manual list badge, editor History button, initial fields and the absence of controls on drafts and one-time prompts. A row reads one number by ID. Opening History still loads only the selected shortcut. The mobile build passed. The browser bridge timed out opening the manual preview, so visual layout and live performance remain unverified.
