---
type: spec
---

# Assistant sign-in: told before it ends, signed in again from anywhere

Plan: [docs/plans/assistant-sign-in.md](../plans/assistant-sign-in.md).

## Why

Claude Code's sign-in has a time limit (`loginExpiresAt` in `claude auth status`). When it ends on a computer nobody sits at, such as a headless service answering Slack, every message there goes unanswered with no word to anyone, and the only fix was to open a terminal on that computer and run `claude auth login`. On 2026-12-29 TwinsAI Bot went silent this way for most of a day.

## Path to a result

- **Entry, before it ends:** 24 hours before an assistant's sign-in ends, the app and the channels say so.
- **Entry, after it ended:** a message to a signed-out assistant is not answered. The app shows **Sign in**, and the channel thread that asked gets a sign-in link.
- **Result:** the assistant is signed in again on that computer, and the messages that were not answered are answered.
- **Shape:** one sheet in the app, one web page for channels, no terminal.

## Who may sign in

Anyone the app is open for, and anyone a channel answers (Alex, 2026-12-30). On Slack that is every person in the workspace, so a colleague can sign the computer in to their own Claude account. This is a deliberate choice, recorded here so it is not mistaken for an oversight.

## What the assistant offers

A provider offers sign-in by implementing `signIn()` (see [provider libraries](../provider-plugins.md#sign-in)). It returns a link and one of two ways to finish:

| Way | Assistant | What the person does |
| --- | --- | --- |
| Code back | Claude Code (`claude auth login`), Claude tmux | Opens the link, approves, copies the code the page shows, pastes it into GeckIt |
| Code shown | Codex (`codex login --device-auth`) | Opens the link and types the code GeckIt shows |

A provider without `signIn()` keeps today's text: "Run `<loginCommand>` in a terminal". The expiry warning needs `account().expiresAt`; Claude Code reports it, Codex does not.

## In the app

### Where Sign in appears

- The status bar and the composer where they say an assistant is signed out: "Nobody is signed in." followed by a **Sign in** button.
- The status bar while a sign-in ends within 24 hours: "Claude sign-in ends in 5 h" with a **Sign in** button.
- One system notification per sign-in end: title "Claude Code sign-in ends soon", body "On alex-mbp, Jan 8 at 14:19. Sign in again in GeckIt to keep answering."

### The sheet

| State | Shows |
| --- | --- |
| Starting | Title **Sign in to Claude Code**, "Getting a sign-in link…" |
| Ready, code back | 1. **Open the sign-in page** (button, opens the link in the browser). 2. "Paste the code the page shows" field, **Sign in** button (disabled while empty). Footnote: "On this computer the page may finish by itself." |
| Ready, code shown | 1. **Open the sign-in page**. 2. "Enter this code there:" the code in large monospace with **Copy**. "Waiting for you to finish…" |
| Checking | **Sign in** reads "Signing in…", field disabled |
| Signed in | Check mark, "Signed in to Claude Code", closes after 2 s |
| Failed | The tool's own reason, such as "That code wasn't accepted. It may be incomplete, expired, already used, or from an earlier sign-in attempt." and **Try again** (starts a new sign-in) |
| Closed | Closing the sheet cancels a sign-in still waiting |

One sign-in at a time per assistant on a computer: a second Sign in while one waits shows the same sheet state.

## In a channel

### Before it ends

Posted once per sign-in end, to the channel's owner chat, or where it has none to the thread a person last wrote in:

> Claude Code's sign-in on twinsaibot-prod ends Jan 8 at 19:19 UTC. Sign in again in GeckIt before then. After it ends, the next message here gets a sign-in link.

### After it ended

Posted in each thread with a message that was not answered:

> Claude Code is signed out on twinsaibot-prod, so this was not answered. Sign in here, the link works for 15 minutes:
> https://geckit-signal.web.app/s/#…
> The waiting messages are answered after sign-in.

The same link is reused while it is valid; a message after it expired gets a new one.

When the sign-in finishes: "Signed in to Claude Code on twinsaibot-prod. Answering the waiting messages now." When it fails: "Sign-in to Claude Code failed: <reason>" and a new link.

### The page

The sealed secrets page with a sign-in card:

| State | Shows |
| --- | --- |
| Ready, code back | **Sign in to Claude Code on twinsaibot-prod**. "Do not forward this link." 1. **Open Claude sign-in** (opens the assistant's link in a new tab). 2. Field **Code**, button **Send code**. Foot: "The code is encrypted for twinsaibot-prod on this page." |
| Ready, code shown | 1. **Open sign-in**. 2. "Enter this code there:" the code. No field. |
| Sending | Button reads "Sending…" |
| Sent | **Code sent to twinsaibot-prod**, "The thread says when the sign-in is done. You can close this page." |
| Already used, Expired, Not valid | As for secrets, with "Write in the thread again for a new link." |

The code never appears in the thread, the relay or GeckIt's logs: the page seals it to a one-time key the service holds in memory for that sign-in.

## Acceptance conditions

- `claude auth status` reports `loginExpiresAt` within 24 h -> one notification in the app, one channel message per channel, the status bar shows the time left.
- A Manager message fails because Claude Code is signed out -> the thread gets the expired message with a page link, within the time the turn takes to end.
- The page link is opened, the Claude link followed, the code sent -> the computer signs in, the thread says so, and the waiting Manager threads are retried.
- A wrong code -> the thread says why and gives a new link.
- In the app, Sign in -> sheet -> code pasted -> signed in, the "Nobody is signed in" text goes away.
- Codex: Sign in shows the device code; finishing on OpenAI's page signs in with nothing pasted.
- Claude tmux: an expired sign-in ends the turn as signed out (not "Stopped with an error") and offers the same Sign in.
