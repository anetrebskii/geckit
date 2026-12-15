Run npm test -- test/sessions.test.ts from client. For manual verification populate a board, restart with its provider unavailable, check saved titles and Retry, restore the provider and confirm recovery. Delete a card and restart again.

## Verification on 2026-12-15

The client suite passed 2,498 tests with 11 skipped. Type checking and lint on changed files passed. Tests used isolated provider fixtures and rebuilt the Sessions service with preserved notes. No running user conversations were restarted.
