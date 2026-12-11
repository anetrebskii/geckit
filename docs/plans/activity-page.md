# Activity page in the left panel

- Request: Alex, 2026-12-11: redesign the Activity dashboard and move it to the left panel ("like statistics"); show time per folder, time in GeckIt, reading, writing and dictation, parent tasks finished per day and a 7-day trend.
- Checkout: `/Users/alex/Projects/mine/geckit-activity-page`, branch `feat/activity-page` from local `main` (`a341c564`). The main checkout holds another session's uncommitted folder-grouping edits to the old dialog, left untouched.
- Started: 2026-12-11

## Acceptance conditions

- Press Activity in the left panel, after Quick chats -> the Activity page shows today: time in GeckIt with Reading, Writing and Dictating, tasks finished with 7 bars, folders longest first.
- Pick another day in the strip or press its bar -> every block shows that day.
- Press a folder -> its tasks with their time and Done; press a task -> its conversation opens.
- An empty day, a failed load and loading each show the wording in `docs/ux/time-dashboard.md`.
- Status bar shows "Today 3h 12m"; pressing it shows Activity.
- Parts add up to the total: a second on two devices or typing in an open conversation counts once.
- A parent task counts once, on the day it last reached Done, while Done or Archived.

## Progress

### 1. UX document
- [x] `docs/ux/time-dashboard.md`, approved by Alex ("implement the change"); `docs/ux/time-tracker.md` points to it.

### 2. UI
- [x] `chat/Activity.tsx`, `chat/activity.css`, place `activity` in `places.ts`, `PlacePages.tsx`, `PhoneHome.tsx`; old `TimeDashboard.tsx` and its CSS removed; `TimeToday.tsx` one number.
- Reviewed in Chrome on `sidebar-preview.html?place=activity`: desktop 1280x820 light and dark, folder open, empty day, loading (`time=slow`), failed (`time=error`), phone light. Fixed: No folder row looked disabled; task time misaligned without Done.

### 3. Code
- [x] `countedOnce`, `parentsFinished`, new `ActivityDay` in `shared/time-report.ts`; `TimeTracker.activity()` 7 days, `today()` the same shape; `runtime.ts` passes finished tasks; `time:activity` takes no arguments and now reaches remote clients (phone).

### 4. Distributed skills
- Not applicable: no skill describes Activity.

### 5. Feature list
- Proposed to Alex; not added until approved.

### 6. Tests
- [x] `test/time-tracker.test.ts`: 7 days, counted-once split by folder and task, phone overlap counted once, parent tasks finished rule. Full suite 2,436 passed, 11 skipped.

### 7-8. Verification
- [x] typecheck (node, web), `npm run lint`, `npm run build`, full tests.
- Performance checklist: two items fixed (memo against Chat redraws, compositor-only shimmer).
- Not verified: the real Electron app with real data; the phone app build (`mobile` rebuild needed before shipping); the status bar click in a visible window.
