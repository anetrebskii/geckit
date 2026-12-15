# Recovery plan

Follow [design](design.md) and [board behavior](../../docs/ux/board-loading.md#restart-and-incomplete-history). Use the shared Sessions service and existing notes store, provider adapters and list status events. Preserve the public client contract. Use local fixtures without provider calls or credentials. No new dependency or layout. Test the TypeScript service with Vitest, then run typecheck and lint.
