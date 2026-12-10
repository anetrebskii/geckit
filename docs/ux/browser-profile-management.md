---
type: spec
status: approved
owner: Alex
created: 2026-11-12
---

# UX: Manual browser profiles and profile transfer

Spec: [028-browser-profile-management](../../specs/028-browser-profile-management/spec.md). Extends [remote browser profiles](remote-browser-profiles.md) and [test browsers](chrome-testing.md). Alex explicitly requested the section label "Web Browser" and profiles as the primary content later in the same session. Alex approved implementation with "implement" in Codex session 01a1cfc9-730a-79f2-9338-01d850ff59a9 on 2026-11-12.

## 1. Why

The existing Settings list mixes profile identifiers, account notes and status in one wrapping sentence. Three equal actions consume the space needed to identify the profile, and the creation form compresses its inputs into a single row. Alex wants to create profiles himself, open their browsers and sign in, then reuse or back up those profiles.

### Path to a result

- **Entry and result:** Settings > Web Browser > Browser profiles. Press "New profile", enter a name and, if useful, a description, press "Create profile", then "Open browser" for that saved profile. Sign in manually in its Camoufox window. Later tasks can use `geckit:<name>`.
- **Readiness:** A saved profile is available to open. "Open" reports a running browser, not successful authentication. GeckIt does not inspect or invent account sign-in status. Profile management remains visible when Chrome through GeckIt is off. Creation/deletion remain available; opening and live sign-in require enabling the connection below. The first browser launch may download Camoufox.
- **Decisions and order:** Choose a stable short name and identify the intended account. Open the saved profile, then sign in. On this computer Open browser is the only way in; when viewing another computer, Open browser shows the live view.
- **Shape:** Profile management leads the section; Chrome extension/connection setup follows below as secondary content. New profile is the prominent section action. One list and a disclosed creation form directly below the heading, because the name and the optional description are independent fields. Separate setup pages would make a small repeated operation longer. Profiles sit in one grouped list, macOS Settings style: each row has a letter badge, `geckit:<name>` with its open/closed dot, and its description, when there is one, on one line under it. Open browser is the row's only visible action; Edit and Delete live in the row's More menu (the ellipsis button). Edit turns the row into the same two-field form, filled in, with Cancel and Save. The creation form opens as the first block inside the same group, with labels beside the fields.
- **First use and return:** The empty list leads to New profile. Cancelling the form saves nothing. Leaving Settings keeps saved profiles and sign-ins; unsaved form input is not promised across closing Settings. A closed profile can be opened again. If startup fails, show its reason and allow another attempt.
- **Transfer:** Close the source profile, run `geckit browser profiles export <name> --output <file>`, transfer that file yourself, then run `geckit browser profiles import <file> --name <new-name>` on the destination computer. Open the imported browser and check its accounts. Import completion means files restored, not signed in.

## 2. What is added

| Surface | What appears | When visible |
| --- | --- | --- |
| Existing Settings > Web Browser | "Browser profiles", short explanation and "New profile" | Supported platform, including when the connection is off |
| Existing profile list | Grouped list; badge, name, open/closed dot and description per row; Open browser plus a More menu with Edit and Delete | Profiles exist |
| Creation form | Visible labels "Profile name" and "Description" (optional), naming hint, Cancel and Create profile | New profile pressed |
| Existing row actions | Busy wording and local error feedback | Operation pending or failed |
| CLI help and commands | Export/import syntax, result path and authentication limitation | Help or transfer command |

## 3. States

| State | When | What the person sees | What to do |
| --- | --- | --- | --- |
| Empty | No profiles | "No browser profiles yet. Create one, then open it to sign in." | New profile |
| Saved, closed | Profile exists without live browser | "Closed" | Open browser |
| Connection off | Chrome through GeckIt is off | "Turn on Chrome through GeckIt below to open a browser or sign in."; opening/sign-in disabled | Enable the connection below |
| Open | Live driver reports the profile | "Open" | Use the browser; close its window when finished |
| Creating | Valid form submitted | "Creating..."; submission disabled | Wait for result |
| Opening | Open browser pressed | "Opening..." on that profile | Wait for result |
| Failed | Backend rejects an operation | Backend's reason in the relevant form or row | Correct input or retry the action |
| Delete confirmation | Delete pressed | "Delete geckit:<name>? Its sign-ins and history go with it." | Cancel or Delete |
| Exported | Archive written | "Exported geckit:<name> to <file>. Sign-ins and saved passwords may need to be set up again on another computer. This archive can contain sensitive website data." | Keep the file private; copy it to destination if needed |
| Imported | Valid archive restored | "Imported geckit:<name>. Open it with geckit browser start geckit:<name> and check your accounts. Sign-ins and saved passwords may need to be set up again on this computer." | Open browser and check accounts |
| Transfer refused | Busy profile, collision or invalid archive | Specific reason; no success message | Close source browser, choose another name/path or provide a valid archive |

## 4. Transitions

```mermaid
stateDiagram-v2
  direction LR
  classDef quiet fill:#e5e7eb,stroke:#9ca3af,color:#111827
  classDef going fill:#dbeafe,stroke:#2563eb,color:#111827
  classDef hands fill:#fee2e2,stroke:#dc2626,color:#111827
  state "Profile list" as list
  state "New profile" as draft
  state "Creating" as creating
  state "Saved profile" as saved
  state "Opening browser" as opening
  state "Browser open" as opened
  state "Delete confirmation" as deleting
  [*] --> list
  list --> draft: New profile
  draft --> list: Cancel
  draft --> creating: Create profile
  creating --> draft: Save failed
  creating --> saved: Save succeeded
  saved --> opening: Open browser
  opening --> saved: Start failed
  opening --> opened: Driver ready
  opened --> saved: Window closed
  saved --> deleting: Delete
  opened --> deleting: Delete
  deleting --> saved: Cancel
  deleting --> list: Delete succeeded
  deleting --> saved: Delete failed
  class list,draft,saved,opened quiet
  class creating,opening going
  class deleting hands
```

| From | Event | To | What the person sees |
| --- | --- | --- | --- |
| List | Press New profile | Draft | Labelled form; focus enters Profile name |
| Draft | Press Cancel or Escape in form | List | Form closes; focus returns to New profile; no saved change |
| Draft | Submit valid input with Create profile or Enter | Creating | Creating...; inputs and submit disabled |
| Creating | Save succeeds, automatically | Saved | Form closes, new profile appears; focus moves to its Open browser action |
| Creating | Save fails, automatically | Draft | Input retained; backend reason appears; controls enabled |
| Saved | Press Open browser | Opening | Opening... on that profile |
| Opening | Driver is ready, automatically | Open | Chrome window appears; status becomes Open after refresh |
| Opening | Startup fails, automatically | Saved | Reason appears beside the row; Open browser can retry |
| Open | Person closes its Chrome window | Saved | Closed after normal state refresh; sign-ins remain in profile |
| Saved or open | Choose Edit in the row's More menu | Edit form in the row | Name and description filled in; focus enters Profile name, or Description when the browser is open (the name is then disabled: "Close its browser to rename it."); Save stays disabled until something changes |
| Edit form | Press Cancel or Escape | Previous row | Nothing saved; focus returns to the row's More button |
| Edit form | Save succeeds | Saved | Description-only: row shows the new text, focus returns to More. Rename: the row appears under the new name with its sign-ins, focus on its Open browser |
| Edit form | Save fails (name taken, browser opened meanwhile) | Edit form | Input kept; backend reason shown; Save can retry |
| Saved or open, another computer | Press Open browser | Existing live view | Existing Opening, Live, Failed, Done behavior from feature 025; focus enters Done |
| Saved or open | Choose Delete in the row's More menu | Confirmation | Exact confirmation inside the row with Cancel and Delete; focus enters Cancel |
| Confirmation | Press Cancel or Escape | Previous row | Existing profile restored; focus returns to the row's More button |
| Confirmation | Press Delete, operation succeeds automatically | List | Profile row disappears; focus moves to New profile |
| Confirmation | Delete fails, automatically | Previous row | Reason remains visible; profile preserved where deletion did not succeed |
| Closed source | CLI export succeeds | Exported | File path and authentication limitation |
| Any source | CLI export fails | Same source | Failure reason; no completed archive |
| Unused name | CLI import succeeds | Saved destination | Imported message with opening command and authentication limitation |
| Unused name | CLI import fails | Unused name | Failure reason; partial destination removed |

## 5. What stays silent

| State or detail | Why |
| --- | --- |
| Browser process IDs, local paths, generated project hashes and Chrome encryption internals | They do not help choose the next Settings action; CLI retains the exact geckit:<name> identifier |
| Account authentication | The description says what a profile is for, not a verified login; no invented signed-in badge |
| Ordinary state polling | Open/closed status is sufficient feedback; do not announce every refresh |
| Successful deletion | Removing the row is feedback; no extra toast |

## 6. Thresholds and time

| Number | Meaning | Reason |
| --- | --- | --- |
| 1-40 characters | Existing lowercase profile name rule: letters, digits and hyphens, beginning with a letter or digit | Preserve names accepted by the existing CLI and browser store |
| 120 characters | Existing normalized account-note limit | Keep UI and CLI aligned with saved metadata |
| 2 seconds | Existing Settings state refresh | Reuse current polling; do not add profile-specific timers |
| 15 minutes | Existing one-time remote sign-in link lifetime | Unchanged feature 025 behavior |

No new time threshold is introduced by this change.

## 7. Wording

| Purpose | Exact text |
| --- | --- |
| Settings section | "Web Browser" |
| Connection off | "Turn on Chrome through GeckIt below to open a browser or sign in." |
| Heading | "Browser profiles" |
| Explanation | "Separate browser profiles for your accounts. Create a profile, open its browser and sign in yourself. Sign-ins stay on this computer." |
| Create entry | "New profile" |
| Name label and hint | "Profile name"; "Lowercase letters, numbers and hyphens. Used as geckit:<name> in conversations." |
| Description label, placeholder and hint | "Description"; "GitHub as alex@example.com"; "Optional. Assistants read it to pick the right profile for a task." Alex asked on 2026-11-12 for it not to be mandatory, and noted that assistants use it to choose a profile. |
| Edit | "Edit"; "Save"; "Saving..."; rename hint "Lowercase letters, numbers and hyphens. Conversations and settings that use the old name need the new one."; open browser "Close its browser to rename it."; refusal "Close geckit:<name> before renaming it." Alex asked on 2026-11-12 for name and description to be editable. |
| Creation | "Create profile"; "Creating..."; "Cancel" |
| Row actions | "Open browser"; "Opening..."; "Edit"; "Delete" |
| Status | "Open"; "Closed" |
| Empty | "No browser profiles yet. Create one, then open it to sign in." |
| Duplicate | "A profile named <name> already exists. Choose another name." |
| Transfer busy | "Close geckit:<name> before exporting it. Its browser data is still in use." |
| Import collision | "geckit:<name> already exists. Import with a different --name." |
| Existing output | "The output file already exists. Choose another --output path." |

Existing download and live-view wording is retained. Backend errors preserve their reason, without a second generic banner. Exported and imported wording is recorded in section 3.

## 8. Edge cases

- **Empty:** One sentence plus New profile; no CLI command is required to begin.
- **Long content:** Long names and notes are cut with an ellipsis on one line each, the full note in its tooltip; actions stay on the row's right. The Settings body scrolls, with its footer reachable. Keep text selectable.
- **Disconnection:** Existing remote-computer boundary reports the failure; do not silently operate locally.
- **Repeated action:** Disable submission/actions while their operation runs. On error, retain the form and allow retry.
- **Stale state:** Backend checks uniqueness and busy state again. UI validation does not authorize overwriting a profile or archiving an active browser.
- **Deletion during use:** Existing stop rules remain; if another conversation owns the profile, show refusal and keep the profile.
- **Archive input:** Validate names, normalized relative paths, regular-file entries and metadata before publication; reject traversal and symbolic links. Import into staging and publish only a complete new profile.
- **Moved sessions:** Do not decrypt credentials or claim that copied cookies will be accepted by a site. Chrome version and operating-system differences can require reconfiguration.
- **Keyboard:** Tab reaches all controls, Enter submits the valid form, Escape cancels a local form/confirmation before closing Settings, and focus returns to the opener or the created row. Live sign-in moves focus into its dialog; Escape outside the remote page keyboard closes only that view and restores Sign in, while Escape typed into the remote page is forwarded there. Error messages are announced; normal state refresh must not steal focus.

## 9. What is deliberately absent

| Not added | Reason |
| --- | --- |
| Ordinary Chrome profile migration | The screenshot and managed lifecycle concern Camoufox test browsers; personal Chrome keeps its own storage and windows |
| Automatic cookie extraction, decryption or operating-system key-store transfer | File backup must respect Chrome's credential protection |
| Guaranteed portable sign-in | OS encryption and site/device binding prevent that promise |
| Automatic archive delivery to paired computers | File transfer is separate from profile backup/restore and its path semantics |
| Export/import buttons in Settings | This request puts transfer in the CLI; keep the UI focused on manual creation and use |
| Search, filters or new navigation tabs | Not needed to resolve the screenshot's layout or requested flow |

## 10. Forks

### Local manual sign-in or live view by default

| Option | Verdict |
| --- | --- |
| Open browser is the primary row action; live Sign in remains secondary | Chosen: Alex explicitly wants to create profiles and sign in manually |
| Force every sign-in through live view | Rejected: unnecessary indirection when the computer is in front of the person |

### Transfer capability and prior scope

| Option | Verdict |
| --- | --- |
| Back up browser files and metadata, then restore under a new name; reauthenticate as needed | Proposed: useful backup/transfer without claiming portable authentication |
| Export only profile names and account notes | Rejected: does not back up the browser profile Alex asked to export |
| Copy decrypted sessions to guarantee sign-in on another machine | Rejected: conflicts with operating-system and site protection |

Feature 025 excluded all profile copying. This proposal changes that scope for explicit file backup/restore only. Its remote live sign-in and no-key-store-transfer decisions remain. Alex approved this document and implementation on 2026-11-12.

## 11. Reconciliation with requirements

| Requirement | Covered by |
| --- | --- |
| FR-001, FR-002 | Journey, separate row identity, manual Open browser action |
| FR-003, FR-004, FR-005 | States, transitions, errors, keyboard and existing live-view/delete behavior |
| FR-006, FR-007, FR-009 | Transfer journey, busy/collision refusal, staging and archive validation |
| FR-008, FR-010 | Transfer wording, exclusions and CLI help |

**Missing from the request:** Exact archive format and file-size limits belong to the implementation plan. Whether the user intends automatic remote file transfer is unspecified; this proposal uses manual transfer. Live authentication on a second machine remains a separate integration check and cannot be inferred from a synthetic round trip.

## Camoufox migration (2026-11-13)

This section supersedes the earlier backend and download wording in the original profile-management specification above.

### 1. Result and journey

Settings > Web Browser keeps the existing create, Open, More > Edit, Sign in and Delete paths. A named profile now opens Camoufox. Create saves a profile without downloading the browser; the first Open or Sign in installs Camoufox and then completes the requested action. A saved profile is not proof of a website login.

### 2. Surfaces

BrowserProfiles names Camoufox and explains that it uses system fonts. First-use downloads use version-pinned font-free GeckIt repacks from a separate public GitHub Releases repository, with a pinned checksum per platform. The repacks retain the upstream browser files, modes and license notices; only font directories are removed. The managed browser driver and profile archive use Firefox profiles; personal Chrome profiles retain their extension integration. Existing Chrome profile names and notes appear as fresh Camoufox profiles once, while original Chrome folders remain untouched.

### 3. States

Absent: explain the first-use download. Downloading: show received and total bytes. Installing: show installation while fonts are excluded. Failed: show the error and let Open or Sign in retry. Ready: show the installed version and the normal profile actions. Migrated: explain that previous Chrome accounts need another sign-in. A closed profile may be renamed; an open profile may only change its description.

### 4. Transitions

```mermaid
stateDiagram-v2
  Absent --> Downloading: Open or Sign in
  Downloading --> Installing: download verified
  Installing --> Ready: publish installation
  Downloading --> Failed: network or checksum error
  Installing --> Failed: extraction error
  Failed --> Downloading: retry action
  Ready --> Open: requested action resumes automatically
  Open --> Ready: browser closes
```

| From | Event | To | What the user sees |
|---|---|---|---|
| Absent | Press Open or Sign in | Downloading | Download progress; requested action remains pending |
| Downloading | Download finishes, automatically | Installing | "Installing Camoufox without bundled fonts..." |
| Installing | Installation finishes, automatically | Open | Browser window or sign-in view |
| Downloading or Installing | Operation fails | Failed | "Camoufox could not be installed: {error}. Try Open browser again." |
| Failed | Press Open or Sign in | Downloading | A fresh attempt |
| Open | Close the window | Ready | Open and rename are available again |
| Closed | Save a new name | Closed | The same Firefox data and note under the new name |
| Sign in | Close the sign-in view | Ready | Sign-in tab closes; cookies and storage stay in the profile |

### 5. Silent state

Do not show individual archive entries, font filenames or native driver messages during a successful install. Do not claim an account is authenticated from opening or closing its sign-in view.

### 6. Thresholds

Allow up to 15 minutes for first-use installation, and 16 minutes for a remote Open or Sign in so the remote transport does not time out first. Keep the existing two-second Settings refresh and 15-minute sign-in link lifetime. Download progress remains live during verification and extraction. Profiles use the host's fonts; a Linux host must have system fonts installed.

### 7. Wording

"Separate Camoufox profiles for your accounts. Create a profile, open its browser and sign in yourself. Sign-ins stay on this computer."

"Camoufox downloads on first use, about 150-180 MB. This font-free build uses the fonts installed on this computer."

"Previous Chrome profiles need a new sign-in in Camoufox. Their original Chrome data is preserved."

### 8. Edge cases

Concurrent first opens wait for one installation. Interrupted or failed installs never become ready and can be retried. Creating, editing and deleting closed profiles works without a browser binary. Live view remains person-only and uses the same persistent profile as Open. Closing live view does not log out or close other tabs. Imports of older Chrome archives are refused with an explanation; Camoufox archives carry their browser engine. Only the requested profile can be renamed or deleted, and neither action touches the preserved Chrome data.

### 9. Deliberately absent

No automatic conversion of Chrome cookies or passwords to Firefox. No promise that transferred sessions remain accepted by websites. No Chrome-only privileged-page support in Camoufox. No automatic download of font bundles or browser add-ons.

### 10. Decision

Test browsers run on Camoufox, using its native cursor movement and a persistent Firefox context. Use the existing settings workflow rather than adding a second browser chooser. Keep the Node runtime self-contained, without requiring a Python installation.

### 11. Requirements

The user's requested migration covers download and installation without fonts, Open, person-controlled Sign in, rename and retained profiles. App and CLI use the same test-browser commands and tab ownership rules. Real website login is a manual account check, separate from local persistence verification.

## Background browser preparation (2026-11-13)

Alex requested background installation and configuration while GeckIt is running, without waiting for Settings, in Codex session 01a1d56f-1988-7b83-a895-891840ff9774. This supersedes first-use-only installation above; it uses the existing states and screen, with no prototype or new visual surface.

### 1. Result and journey

Starting the service with browser access enabled starts preparing Camoufox in the background. Enabling browser access later starts the same preparation. Normal app use and conversations do not wait for the download or platform dependencies. Readiness means the browser binary and required libraries are prepared; it does not mean a profile is open or an account is signed in. Open and Sign in remain explicit actions and join an existing installation when needed.

### 2. Surfaces

Settings > Web Browser continues to show existing download progress, installation errors and installed version when opened. Settings does not trigger preparation. No new window or notification appears.

### 3. States

The existing absent, downloading, installing, failed and ready states remain. Browser access off does not start preparation. A failed automatic attempt leaves normal work available; explicit Open or Sign in retries setup.

### 4. Transitions

| From | Event | To | What the user sees |
|---|---|---|---|
| Absent | Service starts or browser access is enabled, automatically | Downloading | Nothing outside Settings; existing progress when Settings is opened |
| Downloading | Archive verified, automatically | Installing | Existing installation progress in Settings |
| Installing | Browser and platform dependencies prepared, automatically | Ready | Installed browser state when Settings is opened; no browser window |
| Downloading or installing | Preparation fails, automatically | Failed | Existing failure state in Settings; normal app use continues |
| Failed | Open or Sign in pressed | Downloading or installing | Existing progress; requested action waits and then resumes |
| Ready | Service restarts, automatically | Ready | No browser window; installed files reused |
| Access off | Service starts, automatically | Access off | Nothing; no preparation starts |

### 5. What stays silent

Successful background preparation has no toast, automatic profile launch or account inspection. Ordinary work does not depend on readiness.

### 6. Thresholds and time

Retain existing installer and transport timeouts. Do not introduce periodic retries or additional Settings polling. Concurrent callers reuse the existing installation lock.

### 7. Wording

Existing progress and error wording remains. First-use-only documentation is superseded by background startup preparation; no new UI wording is required for this backend change.

### 8. Edge cases

An unsupported platform skips preparation. Existing installations are reused. Turning browser access off cancels background preparation. Service shutdown also stops its worker and waits for it to exit, preventing further installation writes after shutdown. A later enabled startup or explicit browser action can retry an interrupted installation. Offline startup records failure without failing the service. Subsequent explicit browser actions may retry. Platform library installation runs outside the service process so synchronous package tools cannot block conversations.

### 9. What is deliberately absent

No automatic browser window, account sign-in, profile creation, system font download or Settings navigation. No forced restart of the running service to apply this source change.

### 10. Decision

Prepare during enabled service startup and when access is enabled, instead of waiting for Settings or the first browser action, as explicitly requested. Keep browser actions responsible for opening profiles.

### 11. Requirements

Covers the request to install and configure in the background without waiting for Settings. A real fresh installation and platform dependency checks must be distinguished from mocked startup orchestration tests.

## One way in - 2026-11-15

Open and Sign in did the same thing for the person: open the profile so they sign in. The row's More menu no longer has Sign in; on this computer Open browser opens the Camoufox window, and in a window showing another computer it opens the live view. The live view stays the target of `geckit browser signin` links.

On this computer the More menu has `Show in GeckIt` above Edit: the same profile shown in GeckIt's live view rather than in its own window, for a computer where Camoufox has no window or when the person prefers it there. It is disabled while browser access is off and absent when the window shows another computer, where Open browser already does it.

## Shared test-browser tab lifecycle

The existing **Open browser**, **Show in GeckIt** and CLI `open --profile geckit[:name]` entry points open the profile on demand. A tab is ready when its window or live view appears, or when the CLI returns its ID. A running profile can serve the person and several conversations at once. Profile selection still follows the conversation's project and configured accounts.

| Event | Result |
|---|---|
| The person opens a tab from the app | The tab belongs to the person. A conversation opening a page gets its own tab in the same profile. |
| A page opens a popup | The popup follows the opener's ownership. |
| A conversation lists or inspects a tab in an accessible profile | `pages` labels foreign tabs `[read-only]`. `text`, `read`, `find`, `style` and `wait` can inspect them. |
| A conversation tries to change or close a foreign tab | “This tab belongs to another conversation or the person. Open a separate tab in this profile.” Its own tab remains usable. |
| The person closes the sign-in view or a native tab | Its tab closes. Closing the sign-in view also closes its sign-in popups. If the person closes the view during launch, its tab closes as soon as the launch completes. |
| A conversation moves to Done | Its tabs and popups close automatically. Other tabs keep the profile running. |
| The last tab closes | Camoufox shuts down quietly. The next open starts the same profile with its saved sign-ins. |

A private handoff of a conversation tab keeps its exclusive sign-in behavior and returns the existing tab to the chat when the person finishes. Repeated **Open browser** focuses the person's existing native tab. If a new open arrives during shutdown, GeckIt starts the profile again once the closing driver releases it. The browser reports launch failures in the existing error surface. The app uses its existing opening indicator, focus behavior and controls. No extra permissions or lifecycle notifications are needed, and the approved Done and close actions are the causes of tab removal. This lifecycle applies to Camoufox profiles managed by GeckIt. Personal Chrome has its own extension workflow.

## Camoufox location and language (2026-11-25)

### 1. Journey

From Settings > Web Browser on desktop or Browsers on phone, open a profile's More menu and choose **Location and language**. Review its saved settings and browser defaults, then set only the values needed. Choose a point on the map, find a city on the map, or enter exact coordinates. Save, then reopen Camoufox when ready to use the new values. Sign-ins and open tabs stay available while editing. A site reads the coordinates after it gets location permission.

### 2. Surfaces

The desktop uses the profile's inline editor. The phone uses its existing full sheet. The location map sits above the latitude and longitude fields. Language, Region and Time zone appear below the location group. The profile's host stores the settings and provides the time zone fallback. Older hosts omit the action until they support the settings.

### 3. States

| State | What appears | Next action |
|---|---|---|
| Browser defaults | “Browser default” in blank fields, with the fallback value where available | Enter a value, choose a point, or close |
| Edited | New values and map pin, with Save available when valid | Save or Cancel |
| Invalid coordinates | “Enter latitude from −90 to 90 and longitude from −180 to 180.” | Correct both fields or clear the location |
| Open profile | “Changes apply the next time this profile starts.” | Save and reopen after closing the browser |
| Saving | “Saving…” and disabled controls | Wait for the result |
| Save failed | Local error, with the draft retained | Correct the value or retry |

### 4. Transitions

| From | Event | To | What appears |
|---|---|---|---|
| Profile row | Choose Location and language | Editor | Saved values or defaults |
| Editor | Tap map, choose city or edit coordinates | Edited | Coordinate fields and marker update immediately |
| Edited | Clear location or empty a locale field | Edited | That override shows “Browser default” |
| Edited | Save succeeds | Profile row | The editor closes and the saved values appear on reopening it |
| Edited | Save fails | Editor | Local error with the same draft |
| Editor | Cancel, Back or Escape | Profile row | Draft is discarded |
| Browser closed | Open profile | Browser open | Camoufox starts with the saved settings |

### 5. What stays silent

There is no toast, location permission request in Settings, or notification on reopening the browser.

### 6. Limits

Coordinates use the Geolocation API's latitude and longitude bounds. The browser accepts language subtags, region codes and named time zones. The offline map is a world map with reference cities. Coordinate fields are available for positions beyond the map's visual precision.

### 7. Wording

“Location and language”, “Browser default”, “Find a city”, “Latitude”, “Longitude”, “Clear location”, “Language”, “Region”, “Time zone”, “Changes apply the next time this profile starts.” and “Your public IP stays the same.”

### 8. Edge cases

An empty field restores the browser default. Both coordinate fields must be set or both left empty. Cancel preserves the saved values. A save can be retried after a host disconnect. The bundled map requires no network and receives no real location. A saved location applies to tabs in the same profile and goes with the profile on rename or backup.

### 9. What is deliberately absent

Proxy, IP, VPN and account changes are outside this profile editor. Changing the map point does not choose a region, language or time zone automatically.

### 10. Decision and accessibility

Use separate profile settings so a change applies consistently to the profile's tabs. Map picks are direct and immediate. City and coordinate fields offer keyboard equivalents, and clearing overrides is reversible before saving. A running browser is never closed by this editor. Site permissions stay with existing browser controls.

### 11. Requirements

The requested defaults, editable location, language, region and time zone are covered above. Desktop and phone use the same fields. Verify that the browser reports the selected values and that the renderer preserves and clears values through the normal save path.

Map data: [Natural Earth v5.1.2](https://github.com/nvkelso/natural-earth-vector/tree/v5.1.2/geojson), [public domain](https://www.naturalearthdata.com/about/terms-of-use/).

### Shared Camoufox defaults

In **Settings > Browsers**, choose **Camoufox defaults** to review or change the starting settings for all Camoufox profiles on that computer. **Use system settings** shows the existing system and browser defaults. **Set custom defaults** opens the same map, coordinate and locale controls used by a single profile. Blank fields use their usual system and browser defaults. Save applies the selection at each profile's next start. Cancel, Back and Escape discard the draft.

A profile can override each field separately. Editing a profile shows inherited values in blank fields and the inherited location on the map. For location, latitude and longitude are inherited or overridden together. On older hosts without shared defaults, the profile editor keeps its existing behavior. Shared defaults can be set before a profile is created, and apply to already-created profiles and future ones. Switching back to **Use system settings** clears shared values when saved. Values stay in the draft if the user switches back to **Set custom defaults** before saving.

## Camoufox proxy (2026-12-02)

### 1. Journey

A site refuses a server's data-center IP, so the person routes a Camoufox profile through a proxy in one place. In **Settings > Browsers** they open a profile's **Location, language and proxy** (or **Camoufox defaults**), choose **Proxy**, and enter the address, username and password. Or, in their own terminal, one command: `geckit browser profiles proxy <name>|--default <address> [--user <username>]`, which asks for the password without echo. GeckIt keeps the sign-in as a Website secret named `proxy-<profile>` (`proxy-defaults`), created, replaced and removed with the proxy. At the profile's next start every tab goes through the proxy, and the agent never sees the password.

### 2. Surfaces

A **Proxy** group at the bottom of the existing location editor, desktop only. The phone sheet keeps location and language; it neither shows nor changes the proxy. The settings live in `geckit-proxy.json` beside `geckit-location.json`, apart from it, so a client that saves only location keeps the proxy.

### 3. States

| State | What appears | Next action |
|---|---|---|
| Inherited (profile) | Connection “Default”, with “Default: direct” or “Default: <address>” | Keep, or choose Proxy or Direct |
| Direct | Connection “Direct” | Save |
| Proxy, no sign-in | Address, empty Username and Password (placeholder “None”) | Save |
| Proxy with sign-in | Address and Username; Password placeholder “Saved” | Save; a blank password keeps the saved one |
| Username without password | “Enter the proxy password.” | Enter it |
| SOCKS5 with password | “A SOCKS5 proxy works here without a password. Use its HTTP address for a proxy that signs in.” | Use the HTTP address |
| Invalid address | “Enter the proxy as http://host:port, https://host:port or socks5://host:port.” | Correct it |
| Save failed | Local error, draft kept | Retry |
| Profile start failed | The start error names the proxy problem, such as a missing secret | Fix the secret or proxy, start again |

### 4. Transitions

| From | Event | To | What appears |
|---|---|---|---|
| Editor | Choose Proxy | Proxy fields | Address, Username, Password |
| Editor | Save with a password | Secret saved, then the proxy | Saved; applies at the next start |
| Editor | Save Direct, Default or no username | Proxy saved, its secret removed | Saved |
| Terminal | `geckit browser profiles proxy …` | Same save as the editor | One line saying what the profile now does; refused inside a conversation |
| Browser start | Proxy has a secret | Service asks the broker, hands the sign-in to the browser privately | Tabs open through the proxy |
| Browser start | Secret missing, refused or broker down | Browser does not start | Error; never falls back to a direct connection |

### 5. What stays silent

No notice when a proxy is used. The page's own hint changes from “Your public IP stays the same.” to “Sites see the proxy's IP.”

### 6. Limits

HTTP, HTTPS and SOCKS5 proxies. A password works only with HTTP and HTTPS proxies, since a Website secret's place is an http or https address. WebRTC is kept from revealing the computer's own address while a proxy is set. Location, language and time zone are not matched to the proxy automatically.

### 7. Wording

“Location, language and proxy”, “Proxy”, “Connection”, “Default”, “Direct”, “Proxy address”, “Username”, “Password”, “Saved”, “None”, “Sites see the proxy's IP.”, “Enter the proxy password.”

### 8. Edge cases

A profile's proxy replaces the default's address and sign-in together; choosing Direct turns a default proxy off for that profile. The secret is kept (lifetime Keep) and is listed in Settings > Secrets; removing it there stops the profile from starting until the proxy is saved again with a password. Only the person sets a proxy: the command refuses agents and needs the service's operator token.

### 8a. How to get a proxy (guide)

Under the proxy fields, while Connection is Proxy, a collapsed **How to get a proxy** disclosure. Inside, three choices:

- **SSH tunnel**: “For GeckIt on a server you can reach by SSH. An SSH tunnel from your computer opens a proxy on the server, so sites see your home IP. Nothing opens on your network.” Three numbered steps: a field **SSH login for this computer** (placeholder `you@server`), under “Run this on your computer” a computer choice **macOS / Linux / Windows** (preselected from the computer the window runs on), the command for that system with **Copy** (“Copied” for 1.5 s), one line on keeping it running, and, under “Fill in the proxy address, then Save” (“While the tunnel runs, the server reaches your home internet at socks5://127.0.0.1:18080. No username or password.”), **Fill in socks5://127.0.0.1:18080**, which fills the address and clears username and password.
- **Proxy on your computer**: another computer with GeckIt runs `geckit proxy serve`, an HTTP proxy that signs in with a generated username and password (kept in `~/.geckit/proxy-server.json`, the same at each start, replaced with `--new-password`), listening on port 8899 (`--port`). It prints the public address, username, password and the router port to forward, and reaches only public addresses, never loopback, private, link-local or carrier networks. Three steps: the command for macOS, Linux or Windows with Copy; forward the port on that network's router; enter what it printed above and Save. The command refuses conversations.
- **Proxy service**: “Buy a residential or ISP proxy. Enter its HTTP address, username and password above. Country and session options usually go in the username.”

The guide changes nothing until Use or Save; it is not shown on the phone.

### 9. What is deliberately absent

No proxy on the phone, no automatic location from the proxy's IP, no proxy test button, no rotating-session settings: a provider's sticky session goes in the username.

### 10. Decision

Reuse the Website secret kind with the proxy's address as its place, so no broker change is needed and Settings > Secrets keeps one list; the editor and the command create it themselves (2026-12-02, after “one window and one command”), so the person never makes it by hand. The service, not the browser driver, collects the password, because only the service is trusted with the broker; it passes it to the driver on standard input, never in a file or the environment.
