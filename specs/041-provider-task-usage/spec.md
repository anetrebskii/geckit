# Paginated provider task usage

GeckIt callers can ask a provider which of its tasks used the most tokens within a date range.

- **US1** Obtain a bounded page of usage summaries for configured projects.
- **US2** Keep existing public providers working when they have no usage method.

## Requirements

- **FR-001** Accept a half-open date range in Unix milliseconds and `take` and `skip`. Return at most `take` summaries, ordered by total tokens descending with a stable tie break, and `hasMore`.
- **FR-002** Support recorded local usage for builtin Codex, builtin Claude and Claude tmux. Include subordinate usage once where the provider identifies its parent task. Keep builtin Claude and Claude tmux ownership distinct.
- **FR-003** Return `null` for a provider without this capability. A supported provider with no matching usage returns an empty page.
- **FR-004** Return usage data only. Reuse compact parsed measurements for unchanged transcripts.
