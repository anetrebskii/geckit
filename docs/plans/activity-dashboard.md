# Events Tracking dashboard

- Request: Build the Events Tracking dashboard using Apple design.
- Checkout: `/Users/alex/Projects/mine/geckit`, `main`.
- Started: 2026-12-10.

## Acceptance conditions

- Click Today in desktop Chat to open Activity. Escape and Done close it and return focus to Today.
- Compare 7 or 30 days for Typing, Dictation, Open or AI. Select a day with the chart or the date menu to see its four totals, busiest conversations and message channels.
- Empty days show zero and explain how to record activity. A failed read shows Retry. The sheet fits small desktop windows and follows the active appearance.
- Assumption: The dashboard belongs in local desktop Chat and uses the existing event log. The range defaults to seven days, including today.

## Progress

- [x] Define entry, controls and states in the [time tracker UX](../ux/time-tracker.md#activity-dashboard).
- [x] Build the component and connect the existing time report reader through a local desktop request. Only the open sheet reads history, with at most 30 dates per request. The screen uses GeckIt's appearance tokens and a native dialog.
- [x] Run typecheck, lint, client and mobile builds, and the full client suite. 2,436 tests passed and 11 were skipped. A fixture test checks the service range, daily totals and channel deduplication.
- [x] Review the actual Chat status component preview with fixture data. Verify 7- and 30-day ranges, metric and date selection, arrow navigation, empty state, Retry, and focus return on Done and Escape. Inspect light and dark appearances and vertical scrolling at 480×420. The new component renders only while open and independent of the Chat board. No animation or background polling was added for the dashboard.
- [x] Offer the exact entry for the feature list. Approval is pending. No distributed skills mention the time tracker.

## Result

The dashboard and its daily and task reports are on local `main`. Browser interaction checks used fixtures. The service report was verified with temporary event logs.

## Daily and task detail follow-up

- Request: Show information for each day and details for each task.
- Acceptance: choose any past date, see a row for every day in the range including empty days, and open a day to see every task with recorded time or messages. Each row supplies Typing, Dictation, Open, AI work and Messages. Keep existing chart and rankings.
- Scope: task detail is for the selected day. The dashboard reads up to 30 days at a time, with the date picker reaching earlier history.

By day is the default. Selecting a day shows its task list, and selecting a task shows its activity on every day in the chosen range. Trend keeps the four existing charts.

- The full client suite passed with 2,436 tests passed and 11 skipped. The service fixture covers empty days, older end dates, rejected dates, channel deduplication and tasks with only messages. Typecheck, lint and desktop and mobile web builds passed.
- In the fixture browser, checked the daily table, day-to-task navigation, task history with zero rows for days without activity, older 7- and 30-day ranges, and focus restoration on Escape. Reviewed light 1440×900 and dark 480×420. At the minimum desktop size the table scrolls horizontally inside the sheet.
