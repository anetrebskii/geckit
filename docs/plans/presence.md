# People on cards, in events, and who is here

- Request: see who is connected and which menu or card they are in, as in Google Docs; who created each card; the person instead of "User" in events. Alex, 2026-12-22, day plan 2026-12-22 (GeckIt).
- Checkout: `main`, no worktree
- Started: 2026-12-22

## Acceptance conditions

- A signed-in person creates a card -> the details say "Created by <name>" for everyone, themselves included. The card itself does not (`task-card.md`).
- A signed-in person creates, drags, writes to or finishes a card -> the history has their name.
- A planned task sent by someone else -> it keeps its creator.
- A device nobody is signed in on acts -> cards, messages and history say its name and ID, and Settings, Devices maps the ID to its IP address. Alex, 2026-12-22.
- Two people have one computer open -> each sees the other's face and where they are.
- Assumption: a card started by an assistant, a schedule or before sign-in has no creator.

## Progress

### 1. Prepare the UX document

- [ ] docs/ux/accounts.md updated for cards and events; docs/ux/presence.md is a draft waiting for Alex's approval

### 2. Prepare the UI and test it

- [ ] Cards and details done on sample data; presence waits for item 1

### 3. Write the feature code

- [ ] Cards and events done: client/src/main/sessions/index.ts, main/shortcuts.ts, core/application.ts, service/remote/access.ts, renderer own-account.ts, Chat.tsx, PhoneInfo.tsx. Presence not started
- Also fixed: putting a card back In progress from a phone or another computer failed with "Invalid task status."

### 4. Update the related distributed skills

- [x] Not applicable: no distributed skill describes creators or accounts

### 5. Update the feature list

- [ ] Entry proposed in the conversation, waiting for Alex

### 6. Write unit tests

- [ ] Cards and events: client/test/tags-sessions.test.ts, core-application.test.ts. Device ID and address: remote-access.test.ts, remote-address.test.ts. Presence not started

### 7. Test the feature through UI tools

- [ ] Cards and details on the sidebar preview with sample data in Chrome. Not seen with a real second account

### 8. Test the final UI

- [ ] Cards: light, dark, 1280 x 820, phone 390 x 844. Presence not started

## Result

- Delivery: local changes on `main`, not committed
- Remaining blockers: Alex's approval of docs/ux/presence.md
