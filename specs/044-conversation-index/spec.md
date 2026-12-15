# Conversation recovery after restart

US1. As a returning user I can see saved cards before providers respond.
FR1. Restore the last visible titles, times and project associations for Claude, Codex and installed providers. Keep account settings, project scope, visibility, status and deletion rules. Do not copy transcripts or restore execution from a card.

US2. As a user with an unavailable provider I can still find my cards.
FR2. Show existing refresh and failure indicators. Merge partial reads without losing missing cards. Retry failures automatically with bounded exponential backoff and allow manual retry.
FR3. Verify an unexpectedly empty project before removing saved cards. Successful explicit deletion takes effect immediately.

Acceptance requires offline tests for each provider family, no waiting on a stalled refresh with saved cards, recovery without user input and no resurrection after deletion.
