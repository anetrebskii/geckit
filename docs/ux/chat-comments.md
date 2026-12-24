---
type: spec
status: draft
owner: Alex
created: 2026-12-24
---

# UX: Comments on text in a conversation

Alex asked to comment on text inside a chat and then have the assistant address the comments. He approved this shape in conversation on 2026-12-24.

## 1. Path to the result

Select words in the conversation, press Comment in the selection bar (`selection-task.md`), write, Enter. Do it again elsewhere. Send: the assistant gets every comment under the words it is on, in one message. Nothing goes to it before that.

There is nothing to set up. Each comment is about its own words; what is typed in the composer is about all of them.

## 2. States

| State | When it happens | What the person sees | What to do |
|---|---|---|---|
| No comments | Default | The conversation as before | Select text |
| Writing | Comment pressed, a marked place pressed, or a comment's row pressed | The words marked strongly; a 320 px field under them, over them where there is no room, always inside the transcript. The words are scrolled to when they are out of view | Enter keeps, Shift+Enter is a new line, Esc leaves it as it was |
| Kept | Enter, the button, or a press anywhere else with something written | The words marked lightly; a row over the composer with a speech bubble, which tells it from a queued message, the comment and its words; the cursor in the composer | Send, press to edit, or delete |
| Sent | Send, with or without a message typed | Rows and marks gone, one message in the conversation or its queue | |
| Not sent | Sending failed | The rows, the marks and the draft back, the error over the composer | Send again |
| Words not found | The message is not loaded, or its text changed | The row as before, no mark; the field opens at the foot of the transcript | Same as Kept |

Comments are kept for each conversation on this computer, as drafts are, and survive a restart.

## 3. The message

What is typed comes first, so a `/command` stays a command. One comment is where its words are, its quote, and the comment under it. Several:

```
Address each of these comments:

1. In your message that begins “Here are the plans you asked for.”, under “Pricing”, row 2 (“Pro”), column 3 (“Trial”):

   > 14 days

   Make it 30

2. In your message that begins “Here are the plans you asked for.”, under “Limits”, at “A trial lasts [14 days] for everyone.”, occurrence 7 of 8 in that message:

   > 14 days

   Say it once
```

**Where the words are** (Alex, 2026-12-24: "I can select the same text in different table and different rows, paragraphs, and AI should differentiate it"). It is read when Comment is pressed, since the message may not be loaded when it is sent:

| Part | Said when |
|---|---|
| Whose message it is, "your message" for the assistant's and "the user's message" for a person's, and how it begins, 80 characters | Always; a comment can be on any message in the conversation, old ones and the person's own included |
| How many later messages of theirs begin the same | There are some, such as several answers that begin "Done." |
| The nearest heading above | There is one |
| Row and column, each with its number and name | The words are in a table; from one cell to another when they cross cells; which table when the message has several |
| Up to 60 characters on each side, the words in brackets | The words are not in a table, and are not the whole paragraph, which the quote has already |
| Which occurrence of how many | The words are not in a table and are in the message more than once |

A comment's row over the composer shows the table row and column too, and its tooltip the whole reference.

The message says who sent it, as every message does. A comment someone else wrote is sent with its author: `Dana Whitfield: No, use the vault`.

A message starting with `!` runs in the folder and is not for the assistant, so comments wait for the next one.

## 4. Wording

| Element | Text |
|---|---|
| Field placeholder | Comment on this text |
| Field button | Comment; Save for one already kept |
| Delete | Delete comment |
| Head over the rows | "1 comment, sent when you press Send", "3 comments, sent when you press Send". Not "with your next message": messages already queued go without them |
| Row tooltip | Show in the conversation and edit |

## 5. Thresholds

| Number | Value | Why so |
|---|---|---|
| Quote length | 4,000 characters | The selection bar's own limit |
| Rows shown | About 3, then the list scrolls | The queue's own limit; the conversation keeps its room |

## 6. Author

Alex, 2026-12-24: "It should keep author of the comment." Each comment keeps who wrote it by ID, as every record does (`accounts.md`): the device always, and the account when someone is signed in on it. The name is looked up when it is shown or sent; a device nobody is signed in on goes by its own name ("iPhone 3F2A9C"). At the computer itself without a sign-in there is an ID and no name. A name or email is never kept. Until the computer says the IDs, which an older GeckIt does not, the device goes by an ID of its own, and the real one takes its place on the comments when it comes.

The picture and name show on the row and in the field only when it is not the person looking, as everywhere in GeckIt. Someone who edits another person's comment does not become its author.

## 7. Edge cases

- **Messages in the queue:** they go as they were queued. The comments wait for Send, and then go in one new message at the end of the queue.
- **The same words twice in a message:** the mark goes to the place nearest where they were selected.
- **An answer still being written, or a run of steps opened:** the marks are found again after each change.
- **Another conversation, or New task, opened from the keyboard while writing:** what was written is kept.
- **The conversation open in two windows:** as with drafts, each window holds what it read when it opened.

## 8. What is deliberately absent

| Not done | Why |
|---|---|
| Replies under a comment, resolved comments | They need lasting storage and a way to tie each answer to its comment; the numbers let the assistant answer point by point |
| Seeing comments others have not sent yet | They are kept on the device they were written on, as drafts are; sharing them would need them kept by the service |
| The phone | It has no selection bar; the native selection menu would need an item on iOS and Android |
| Manager's chat | It has no selection bar and a composer of its own |

## 9. Forks

| Option | Verdict |
|---|---|
| Comment in place of Quote | yes: the bar holds four buttons at most, and a comment sent alone is what Quote made |
| Comment as a fifth button | no |
