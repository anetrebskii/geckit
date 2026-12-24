# Comments on text in a conversation

- Request: "I would like to be able leave comments for text inside chat, and then ask AI to address", then "Implement it" on the proposed design.
- Checkout: /Users/alex/Projects/mine/geckit, main. Session https://claude.ai/code/session_012rPUxXBMm21FeYr2fTaEs1.
- Started: 2026-12-24

## Acceptance conditions

- Select text, press Comment, write, Enter -> the words stay marked and a row stands over the composer; nothing is sent.
- Press a mark or a row -> the comment opens to edit or delete; Esc leaves it as it was and the conversation stays open.
- Send -> one message, what was typed first and then every comment under its quote; rows and marks go.
- Sending fails -> draft and comments come back.
- The same words in two rows, tables or paragraphs -> each comment is sent with where its words are (asked 2026-12-24).
- A comment keeps its author -> shown on its row and named in the message when it is not the person looking or sending (asked 2026-12-24).
- Reload -> unsent comments and marks are still there.

## Progress

1. UX document: [x] docs/ux/chat-comments.md, docs/ux/selection-task.md.
2. UI: [x] queue-preview.html, light and dark, 1100x760 and 560x520, in the GeckIt test browser (Firefox).
3. Code: [x] chat/comments.ts, comment-place.ts, ChatComments.tsx, kept.ts (the drafts' storage, now shared), SelectionBar, Composer, useChat, Chat. Typecheck and lint pass.
4. Distributed skills: not applicable, none describes the selection bar.
5. Feature list: [ ] entry proposed to Alex, waiting for his answer.
6. Unit tests: [x] client/test/chat-comments.test.ts.
7. Through the UI: [x] the real Chat and useChat on synthetic IPC (test/browser/conversation-export, sidebar-preview): keep, edit, Esc in list and board, reload, failed send, send, `!` command, Cmd+N while writing. No live assistant was called.
8. Final UI: [x] light and dark. Not checked: Chromium/Electron, the running app's performance.

## Result

- Delivery: pushed to main on 2026-12-24.
