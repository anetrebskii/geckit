---
type: spec
status: implementation authorized
owner: Alex
created: 2026-10-08
---

# UX: assistant status

## 1. Purpose
The current bottom bar describes only the selected assistant. Long installation/version prose obscures usage and gives no overview of other enabled assistants.

## 2. Surfaces
| Surface | Addition | When visible |
| --- | --- | --- |
| Desktop status bar | Assistant icon, short name, compact reported usage; Assistants opens all details | Board and conversation |
| Phone Tasks | One persistent Assistants disclosure row above the tab bar, with enabled count and current assistant summary | Tasks board |
| Desktop dialog / phone sheet | Each assistant's plan, login/availability, program version/installation and all reported limits | Click/tap status |

## 3. States
| State | User sees | Next action |
| --- | --- | --- |
| Loading | "Checking..." | Wait or keep working |
| Account unavailable | "Unavailable" | Read details; check installation/login |
| Not installed | "Not installed" | Read provider installation information |
| Signed out | "Sign in required" | Read login command in details |
| Ready | Reported window label and percentage, or "Limits unavailable" | Open full details if needed |
| Host disconnected | "Last measured" with host name and available measurement | Reconnect host through existing host management |
| Details open | "Assistants", one section per enabled assistant, "Close assistants" | Scroll, close, or Escape |

## 4. Transitions
```mermaid
stateDiagram-v2
  [*] --> Checking
  Checking --> Summary: account response
  Summary --> Details: press status
  Details --> Summary: Close or Escape
  Summary --> Checking: assistant enabled
  Details --> Details: account update
```

| From | Event | To | Visible result |
| --- | --- | --- | --- |
| Checking | Account resolves automatically | Summary | Own account and usage |
| Checking | Request fails automatically | Summary | "Unavailable" |
| Summary | Click/tap assistant or Assistants | Details | All assistant sections; focus enters dialog |
| Details | Close icon, Escape, outside click, phone sheet dismissal | Summary | Opener regains focus; board position preserved |
| Any | Settings enable/disable assistant automatically | Same surface | Enabled list updates; disabled results do not reappear |
| Any | Existing refresh/event automatically | Same surface | Matching assistant updates only |

## 5. What stays silent
Disabled assistants are absent. Conversation paste/upload errors do not become account status. Details never change the composer selection. Installation paths and reset prose stay out of compact summaries.

## 6. Thresholds and time
Reuse the existing five-minute visible-window account refresh and minute reset-label updates. Desktop summaries scroll horizontally when necessary, with a persistent Assistants action so overflow is discoverable. Phone uses one persistent row above the tab bar to preserve board space regardless of assistant count and keep status reachable on a long board. Long quota names may truncate in this row; the assistant name and reported value remain visible. Do not invent limits when the provider reports none.

## 7. Exact labels
"Assistants", "Checking...", "Unavailable", "Not installed", "Sign in required", "Limits unavailable", "Last measured", "Close assistants". Retain provider-supplied quota names and existing plan/program wording in details.

## 8. Edge cases
Empty settings use the existing Claude fallback. Long names truncate only in summaries and wrap in details. Many quotas scroll inside details. At widths up to 420px, each quota stacks its full name and reset time above its meter and value; neither label nor reset line truncates. SSH Claude accounts retain grouping and host labels; do not merge independent library assistant identities even if they use the same subscription. Failed phone requests remain unavailable until an existing refresh succeeds. Responses after disable/unmount are ignored.

## 9. Deliberately absent
No assistant switching from status: composer owns that action. No expanded multi-row desktop footer: it would consume conversation space. No new polling service or provider protocol.

## 10. Decisions
All assistants are independently visible instead of rotating one automatically; stable identity prevents misattributing quotas. Full metadata moves to details; concise summaries serve at-a-glance comparison. Phone replaces existing selected-provider usage prose with a single disclosure.

## 11. Requirement coverage
FR-001/002: independent summaries and details; FR-003: phone row/sheet; FR-004: explicit states; FR-005: host grouping; FR-006: theme, focus and scrolling; FR-007: shared refresh.

Implementation is authorized by Alex's request to design and implement desktop and mobile together; no separate approval gate is introduced.

## Revision - 2026-10-08

Alex rejected the initial details layout and requested a cross icon and a better page design. This request authorizes implementation of the revision. Replace the visible Done button with a cross icon, accessible label "Close assistants"; Escape/outside click/swipe behavior stays the same. The close control remains in the fixed header on both platforms.

The panel prioritizes assistant identity and plan, then reported quota windows. Each assistant has one compact section. Each quota shows its full name and value, a wide usage bar when a proportion is reported, and reset time beneath. Two quota windows share a row on desktop; mobile uses two columns for short percentage windows and a full-width row for long count/unknown quotas. Long names and values wrap without clipping. Metadata follows limits in a quiet line: CLI version, installation source and measured time, without repeating the assistant's name. Login instructions and unavailable states remain explicit. Independent assistant identities and remote account groupings remain unchanged.

Rejected original layout: large prose-first sections and tiny detached meters made quota comparison difficult; the Done wording suggested task completion. Revision uses a clear dismissal icon and makes usage the visual center.

Revision reviewed in actual component fixtures across desktop and phone, light/dark, 320px narrow screens, long quotas, keyboard focus and scrolling. [Review evidence](../../specs/004-assistant-status/design.md#redesign-verification). Native Electron/iPhone verification remains unavailable.

Spacing correction: desktop panel is 520px wide; a single quota or final odd quota spans the full row. Header, section and card padding is reduced. Short paired quotas remain side by side on both platforms.

## Revision - 2026-10-09: limits in Settings

Alex requested that limits appear only in Settings. This supersedes the board/footer summary surfaces above and authorizes implementation.

| Surface | Change | When visible |
| --- | --- | --- |
| Desktop board and conversation | Remove assistant account/usage footer | Always |
| Phone Tasks | Remove Assistants footer and high-usage alerts | Always |
| Desktop Settings > Assistants | "Account and limits" opens existing full assistant details | Settings open |
| Phone Settings > Assistants | "Account and limits" opens existing assistant sheet, including libraries and remote accounts | Settings open |
| Model details and phone conversation information | Remove account quota sections; retain conversation context and model information | Details open |

The state and detail wording above remain in Settings. Closing details returns focus to "Account and limits". Closing Settings returns to the previous board/conversation. No account measurements, percentages, reset times or high-usage alerts appear on those working surfaces. The conversation's actual limit/error state remains visible because it needs action; working-at-once controls remain orchestration controls. Existing account refresh and reset-label timing apply while Settings account details are mounted. No new thresholds or provider behavior. Missing quotas, disconnected hosts, many providers and long names use existing detail states and scrolling.

Rejected: retaining a compact quota footer or quota sections in chat menus, because these repeat Settings information in the space used for work. Existing shared assistant details are reused so independent library identities and host grouping are preserved. Requirement coverage: Settings-only usage, board/composer space, accessible compact send action.

Revision review: actual PhoneHome, PhoneBoard and PhoneSettings in full screen context with bottom navigation at 391x844 CSS pixels in light/dark; the Tasks footer is absent and Settings opens the shared details sheet. Desktop Settings and account details reviewed at 1200x900 in light/dark with five enabled assistant fixtures. Checked alignment, grouping, density, scrolling, close/Escape and restored opener focus. Fixtures isolate UI from actual account/provider calls. Native Electron/iPhone review was not performed.

Performance review against `docs/performance.md`: no problems found. Existing board row memo/comparisons and current-ref callbacks are unchanged. Removed board quota scans and summary rendering reduce per-render work; no new formatter, sorting/filtering, pointer handling or list is introduced. Pending spinner reuses `Icon`'s compositor span and unmounts after delivery. Existing assistant memo compares individual settings fields and host/plan references. Mobile bundle rebuilt. Live profiling was not needed for these control replacements and removals.

### Phone Settings About cleanup - 2026-10-09

The supplied screenshot confirms assistant version and plan rows remain duplicated at the bottom of Settings. About now contains only the existing "GeckIt on <host>" version row, or "-" while the version is unavailable. Claude Code, Codex and library account/program details remain under Assistants > "Account and limits". This supersedes the old About placement without adding states, transitions, wording or timing. Scroll to About to read the host app version; open "Account and limits" to read assistant details. The removed About rows no longer request or subscribe to account information themselves; shared assistant details continue to own those updates. Keep the existing phone group, themes and navigation.

Cleanup review: actual PhoneHome Settings in full screen context at 391x844 CSS pixels in light/dark and 320x844 in light; checked bottom navigation, About alignment and spacing, scrolling, opening "Account and limits", Escape dismissal and restored opener focus. About has only the GeckIt version row. Native iPhone visual inspection was unavailable; signed installation and launch are verified separately.

Cleanup performance review against `docs/performance.md`: no problems found. Removes duplicate account requests, subscription, state updates and rendered rows. No new list, formatter, callback, animation or per-render work. Typecheck, scoped ESLint and mobile build pass. Live profiling was unnecessary for this removal.

## Revision - 2026-10-10: restore at-a-glance status

Alex reports the recently implemented bottom status bar is missing and requests merging all worktrees. Restore the reviewed desktop assistant summaries and phone Tasks disclosure from the implementation already merged in `3f1bc7e`. This reverses the 2026-10-09 Settings-only placement decision for compact status summaries; full details remain in Settings.

| Surface | Change | When visible |
| --- | --- | --- |
| Desktop board and conversation | Show each enabled assistant's short name and up to two reported quota summaries; Assistants opens full details | Always |
| Phone Tasks | Show the enabled assistant count and current assistant summary above bottom navigation; tap opens all details | Tasks board |
| Desktop Settings and phone Settings | Keep "Account and limits" and the full details view | Settings open |

The status refreshes on account events, focus, and the existing five-minute visible refresh. Missing, unavailable, signed-out and stale account states keep their existing exact labels. No quota is inferred. Details keep existing Escape, close, focus return and scrolling behavior. The phone disclosure remains persistent while scrolling the board.

The Settings-only revision is superseded only for these compact summary surfaces. Moving full quota details and installation metadata to Settings remains in effect.

## Revision - 2026-10-12: remove phone Kanban limits again

Alex requests removing limits from mobile Kanban again because the same information is available in Settings. This supersedes the 2026-10-10 phone Tasks disclosure decision. Phone Tasks has no Assistants row, account percentages, reset times or account availability summaries above bottom navigation, in every board column and while scrolling. Settings > Assistants keeps its existing account summary and details sheet. Desktop status remains as specified on 2026-10-10.

Opening Settings shows the existing assistant row; tapping it opens the existing details sheet. Closing the sheet returns focus to its Settings opener; selecting Tasks returns to the board without a quota footer. Missing accounts, disconnected hosts and unavailable quotas remain silent on Tasks and use existing states in Settings. Actual conversation limit errors and working-at-once controls still describe work requiring action. No new wording, transitions, thresholds or timing. No compact replacement footer: it would duplicate Settings again.

Review: actual PhoneHome/PhoneBoard/PhoneSettings in Chrome, full screen at 391x844 in light/dark and 320x844 in light. Checked card hierarchy, bottom navigation, narrow title wrapping, 28-row scrolling to the end, empty In review, Settings details, Tab, Escape and restored opener focus. No quota footer on Tasks; Settings still shows Week 7% and opens both assistant sections. Provider calls were fixtures; native iPhone visual verification was unavailable. Typecheck, scoped ESLint, mobile build and Capacitor iOS asset sync passed. The signed build was installed on Alex's iPhone 13 Pro; automatic launch was denied because the device was locked.

Performance review: no problems found. Removes one persistent component and its account subscriptions/refresh timer from the board. Existing memoized rows, identity preservation, callbacks, formatters and scroll containment are unchanged. No new per-row work, animation or pointer handling; live profiling was unnecessary for this removal. Mobile bundle rebuilt.

## Revision - 2026-10-15: current-chat limits in the right drawer

The phone conversation drawer shows a single read-only "Limits" row for the assistant used by the current chat, for example "5h 42% · Week 75%". Show the first two reported quota windows using the existing provider quota names and value formatting. Percentages mean quota used, as in Settings. Long summaries remain one line with an ellipsis; their full text stays available to accessibility and as a title. No model capabilities, prices, version information, expanded details or extra sheet are shown.

Use the current conversation's provider/account, never another enabled assistant. Builtin Claude on an SSH host uses that host's measured plan; missing host usage never falls back to local usage. Local Claude uses its local measured plan, with its account usage as a fallback. Codex and independent libraries use their own account quota reports. Existing account events and refreshes update the row; opening it adds no account/model lookup or timer. Settings keeps full account information.

While the current account is being obtained, show "Checking..."; known missing/empty quotas show "Unavailable". A missing installation or sign-in shows "Not installed" or "Sign in required". Cached SSH usage remains visible with "Last measured" when its host is not connected. The existing one-line Context row is separate and continues to show conversation capacity. This supersedes the Settings-only rule for the chat drawer; the phone board remains unchanged.

Verification: the actual PhoneInfo component passed browser fixture checks for Codex, local Claude, exact-host Claude, local account fallback, independent-library quotas, zero usage, missing quotas, loading, sign-in and installation states. Missing remote usage did not expose local quotas; disconnected remote usage showed "Last measured". Reviewed the full drawer in dark 390px and light 320px layouts, keyboard focus, scrolling, close/reopen, and long-summary truncation. Normal summaries fit a 44px row; long values retain their full accessible text and title without clipping the Limits label. These checks use account/native-boundary fixtures, not live provider retrieval.

Typecheck, focused ESLint, full lint and phone build/sync passed. Performance review found no new requests, timers, formatters, repeated-list work or animations. Signed version 1.100.0/build 204 was installed in place on the paired iPhone 13 Pro; all 22 bundled web files matched the built assets and device metadata confirmed build 204. Launch was denied because the phone was locked; physical drawer interaction and real account readings remain unverified. Deployment evidence: `/private/tmp/geckit-limits-{bundle-proof,install,app-after,launch}.json`.

## Revision - 2026-12-13

Alex reported the desktop status bar was overwhelmed with five assistants enabled, and asked for icons only that still show the 5-hour and week limits. Each desktop chip is now the assistant icon inside rings, after Apple's Batteries widget and Activity rings: the outer ring is the first reported window (usually 5h), the inner ring the second (usually week); a single window draws one ring, and a window without a proportion, such as credits, draws only its empty track. Alex counts the week exactly, so the last reported window (usually week) is always shown beside the rings as a percentage; the 5h window is the ring alone. Where that window is a balance with no proportion, such as credits, the number is the balance, "3,571 left", red at zero. Rings and number use the existing meter thresholds (70% amber, 90% red). No name is shown unless two chips would share an icon: a Claude account split across hosts shows the host names, and libraries with the same icon show their short names. "Checking...", "Limits unavailable" and a disconnected host's "Last measured" dim the icon; "Sign in required", "Not installed" and "Unavailable" put an amber dot on it. The chip's tooltip and accessible name carry the assistant name, the state and every window with its reset time. Assistants shows the enabled count. The phone row and the details dialog are unchanged.
