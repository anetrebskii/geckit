# Idle compaction

US1. As a GeckIt user I can opt into summarising large open tasks while the cache may still be warm.
FR1. Require over 100,000 context tokens and 50 to under 60 minutes idle. Exclude Done, Archived, busy, queued and approval states.
US2. I can skip an upcoming summary without changing the next turn's preference.
FR2. Show two minutes of warning. New activity cancels it. Never catch up expired timers or repeat the same attempt.
SC1. Recorded driver tests demonstrate one driver.compact() call on eligible idle turns and zero on excluded turns. No guaranteed quota reduction.
