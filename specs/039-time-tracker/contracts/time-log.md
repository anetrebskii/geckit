# Contract: stored time log

The authoritative description is [docs/time-tracker-events.md](../../../docs/time-tracker-events.md). This feature promises readers outside GeckIt (jq, DuckDB, pandas, scripts):

- Location: `<service data folder>/time/YYYY-MM-DD.jsonl`, one file per local date, plus `time/open.json`.
- Lines are only appended. A line, once written, never changes.
- Format version 1: the first line is `{"kind":"file","v":1,...}`. A change older readers cannot ignore raises `v`.
- Within version 1, new kinds and keys may appear; existing keys keep their meaning and type. Optional keys are absent, never `null`.
- Times are UTC ISO 8601 with `Z`.
- No text typed, dictated or sent is ever stored.
