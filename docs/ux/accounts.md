---
type: spec
status: approved 2026-12-22, server side live, app not released
created: 2026-12-22
---

# UX: optional accounts

## 1. Why

Several people can work with one GeckIt, each from their own phone or computer, and GeckIt cannot tell them apart: it knows devices, not people. An account is for collaboration (Alex, 2026-12-22: "It's for collaboration purpose"): it says who is who. Quiet phones follow from the same fact. GeckIt knows which phones are paired with a computer, but not whose they are, so it has two bad choices: send a push to a person who is already sitting at the computer, or silence every paired phone, a colleague's included. An account answers "whose". It also lets Alex see who uses GeckIt, by email, for people who choose to sign in.

**Signing in is never required.** Everything GeckIt does today works the same without it, and nothing asks for it on start.

### Path to the result

- **Entry and result:** the account button at the bottom of the sidebar on the computer, and at the bottom of the menu on the phone, under Settings in both. Sign in with Google. From then on people you work with see your name, and a phone signed in to the same account as a computer stays quiet while you use that computer.
- **Ready when:** the button shows the account's initial and name. Each device signs in for itself: a computer signed in and a phone not signed in is a finished sign-in that changes no notification, and the computer's card says what to do for that.
- **Decisions, in order:** none after pressing Sign in. A device belongs to whoever is signed in on it, so nothing is asked after.
- **Shape:** one small card over the button that opened it, not a page or a Settings section: an account is a who, not a setting, and people look for it in this corner.
- **Coming back:** Sign out and Delete account, in the same card, or sheet on the phone.

## 2. What is added

| Surface | What appears | When |
|---|---|---|
| Chat sidebar, bottom corner under Settings (existing sidebar) | The account button: a person icon and "Sign in", or the account's initial and name; the icon alone while the sidebar is folded | Always |
| Account card (new) | The offer, the account, or what went wrong | The button is pressed; Escape or a press outside closes it |
| Phone's left menu, under Settings (existing) | The same row: a person icon and "Sign in", or the initial and the name | Always |
| Account sheet on the phone (new) | The same states as the card, from the bottom of the screen | The row is pressed; Cancel, a drag down or Back closes it |
| Settings, Devices (existing) | The person's name in the row of a device that is signed in | That device is signed in |
| Task details on the computer, Conversation sheet on the phone (existing) | "Created by Dana Whitfield"; "Last moved by Sam Lee" | The creator is known; someone other than you and the creator moved it last |
| Message (existing) | Who sent it, with their picture or initial, or a device icon where nobody is signed in | The sender is known, your own messages included |
| `geckit-signal.firebaseapp.com/signin` (new page) | "Continue with Google" and what is kept | Opened by GeckIt in the default browser |

Settings keeps its own button and stays one press away. Nothing changes on first start. The prototypes are `docs/design/accounts.html` and `docs/design/accounts-phone.html`.

On the iPhone the system's own sign-in page opens over GeckIt and returns to it, so the waiting state is that page, and closing it is Cancel. On Android the browser opens and brings GeckIt back.

## 3. States

| State | When | What the person sees | What to do |
|---|---|---|---|
| Signed out | Default | The offer and "Sign in with Google" | Nothing, or sign in |
| Waiting | The page is open in the browser | "Finish in your browser", Open the page again and Cancel | Finish in the browser |
| Signed in | The account reached GeckIt | Name, email, Sign out, Delete account | Nothing, or sign in on the phone too |
| Failed | The link ran out | The reason and "Try again" | Try again |
| Expired | Google or Alex ended the sign-in | "Sign in again" | Sign in again |

## 4. Transitions

```mermaid
stateDiagram-v2
  direction LR
  classDef quiet fill:#e5e7eb,stroke:#9ca3af,color:#111827
  classDef wait fill:#fef3c7,stroke:#d97706,color:#111827
  classDef hands fill:#fee2e2,stroke:#dc2626,color:#111827
  classDef done fill:#dcfce7,stroke:#16a34a,color:#111827
  state "Signed out" as out
  state "Waiting" as waiting
  state "Signed in" as signed
  state "Failed" as failed
  state "Expired" as expired
  [*] --> out
  out --> waiting: sign in
  waiting --> signed: Google accepted
  waiting --> out: cancel
  waiting --> failed: no answer
  failed --> waiting: try again
  failed --> out: dismiss
  signed --> out: sign out or delete
  signed --> expired: sign-in ended
  expired --> waiting: sign in again
  expired --> out: sign out
  class out quiet
  class waiting wait
  class signed done
  class failed,expired hands
```

| From | Event | To | What the person sees |
|---|---|---|---|
| Signed out | Pressed "Sign in with Google" | Waiting | The browser opens |
| Waiting | Google accepted, by itself | Signed in | Name and email |
| Waiting | Pressed Cancel | Signed out | The offer; the page's link stops working |
| Waiting | 15 minutes passed, by itself | Failed | "The sign-in link ran out." |
| Failed | Pressed "Try again" | Waiting | A new page |
| Failed | Closed the card | Signed out | The offer, next time |
| Signed in | Pressed "Sign out" | Signed out | The offer; this device's name is gone from Devices, other devices stay signed in |
| Signed in | Confirmed "Delete account" | Signed out | The offer |
| Signed in | Confirmed "Delete account", server not reached | Signed in | "GeckIt could not reach the sign-in service. Check the connection and try again."; nothing is deleted |
| Signed in | The sign-in was ended elsewhere, by itself | Expired | "Sign in again so people you work with can see it is you." |
| Expired | Signed in again | Signed in | Name and email |

When a push goes to a phone:

| The phone | Its person | Push |
|---|---|---|
| Signed in | At any computer signed in to that account | Not sent |
| Signed in | At none of them | Sent |
| Not signed in | Unknown | Waits while the computer that sends it is in use |

## 5. What stays silent

| State | Why it is not shown |
|---|---|
| A push was held back | Saying so would be the interruption it avoids |
| The computer could not say "someone is here" | The push is then sent: an extra notice is better than a lost one |
| Signed out | Shown only as a quiet "Sign in" in the corner. No dot, no reminder, nothing opens by itself |

## 6. Thresholds

| Number | Value | Why |
|---|---|---|
| Away after | 1 minute without input, or at once on lock | The value GeckIt already uses |
| "Here" lapses | 5 minutes | A computer that crashed or lost its network stops holding pushes back |
| "Here" is renewed | Every 4 minutes while in use | One before it lapses; about 15 small writes an hour |
| Sign-in link lives | 15 minutes | The same as a secret's link |

## 7. Wording

| State | Text |
|---|---|
| Signed out | "Sign in so people you work with can see who is who. Optional: GeckIt works the same without an account." |
| Button | "Sign in with Google" |
| Waiting | "Finish in your browser", "Google's sign-in page is open there.", "Open the page again", "Cancel" |
| Signed in | The Google picture, or the initial without one, the name and the email |
| What is kept, on the sign-in page under the button, and on the phone under its buttons | "GeckIt keeps your name, email, your devices, and when and with which version you last used it. Never your conversations or files." |
| Signed in, note on the computer | "Sign in with this account on your phone too, and it stays quiet while you use this computer." |
| Signed in, note on an iPhone | "This phone stays quiet while you use a computer signed in to this account." |
| Link ran out | "Not signed in", "The sign-in link ran out." |
| Delete with no network | "GeckIt could not reach the sign-in service. Check the connection and try again." |
| Expired | "Sign in again so people you work with can see it is you." |
| Delete, phone | "Delete account?", "Your name, email and devices are removed from our server. Conversations on your computers stay." |
| Delete, computer | "Delete your GeckIt account? Your name, email and devices are removed from our server. Conversations on your computers stay." |
| Page, before | "Sign in to GeckIt", "People you work with in GeckIt will see your name and email.", "Continue with Google" |
| Page, link not valid | "This link is not valid.", "Go back to GeckIt and sign in again." |
| Page, after | "Signed in", "You can close this page and return to GeckIt." |

## 8. Edge cases

- **Two people, one computer account:** the account is whoever signed in to GeckIt there. A phone signed in as someone else, or not at all, keeps getting pushes.
- **Several computers in use:** each says "here" for itself; the phone is quiet while any of them does.
- **A remote server with no one at it:** it needs no sign-in. It sends the push, and the push service holds it back when the phone's person is at another computer.
- **Pressed twice:** the second press opens the same page again.
- **A link sent by someone else:** the page hands its answer only to GeckIt on the device where it is opened, so the sender gets nothing.
- **The picture** (Alex, 2026-12-22: "I want to see avatar"): a 96 px copy made by the sign-in page and kept on that device. Our server never gets it. Since 2026-12-22, when Alex asked for avatars on cards, the computers the device connects to keep a copy and show it to everyone connected to them; the account card says so. Remove in Settings, People deletes that copy. A picture changed at Google shows after the next sign-in.
- **What a record keeps** (Alex, 2026-12-24: "user id may not be set, but client id yes"): who created a task, sent a message, moved a card, read an answer or wrote a comment is kept as a client ID, always, and a user ID when someone was signed in. A client is a paired device or the computer itself; the user ID is the account's own at Firebase. One client can have had many accounts (Alex, 2026-12-24), and all of them are kept with it; what was done on it while nobody was signed in goes by the device's name, never by one of theirs. Names, emails and pictures are in one place on the computer that has the tasks, `people.json`, and are looked up when shown, so a changed name or email shows on old tasks and messages too. Device keys, push addresses and IP addresses are not in it.
- **The computer's own ID** lasts without a sign-in and through signing out. It is on what is done at the computer, and no name is shown for it while nobody is signed in there.
- **Someone known by email first, or whose account was made again:** the same email is the same person, so there is one of them, and what they did before stays theirs.
- **Removed in Settings, People:** they leave the list and their picture is deleted. Their name stays on what they did. Their email stays beside it, so that they are the same person if they connect again.
- **A removed device** keeps its name on what was done from it.
- **Records from before 2026-12-24:** they never said which device a signed-in person used, so they have a user ID and no client ID. At the first start after the update a copy of the old files is put in the data folder, in `backups/people-<time>`, because an older GeckIt cannot read the new ones. To go back: quit GeckIt, copy those files back into the data folder, and start the older version.
- **A name is not proof:** each device says who is signed in on it, and the computer believes it. A name decides nothing about access.
- **Assistants:** what an assistant or a schedule does carries no person's name and no ID. An assistant that reads a task's history gets names, never an ID or email. A task an assistant asked for says its parent task instead, and a scheduled run says nothing; a shortcut run by hand is created by whoever ran it.
- **A planned task sent by someone else:** it keeps the name of who planned it, and the move to In progress has the name of who sent it.
- **Not signed in, on a phone or another computer:** the device stands in for the person, by its name and a short ID: "iPhone 3F2A9C", "iPhone 3F2A9C, not signed in" on hover. Tasks, messages and the history carry it. The ID is the pairing's, so it stays the same when the device changes networks, and pairing again gives a new one.
- **The ID and the IP address:** Settings, Devices and `geckit devices list` show for each device its ID and the IP address of its last connection. Over the relay it is the public address the device itself gave, or none. Only the latest address is kept, and other devices are not shown it.
- **Tasks from before this:** they have no creator, and none is guessed.
- **History of a task:** each move between columns keeps who made it: dragging a card, creating it, writing to it, and finishing its checklist by hand. At the computer itself without a sign-in the history says "User"; "Worker / system" is what nobody did by hand.
- **Android:** signing in works the same; the note about a quiet phone is left out, since GeckIt sends no pushes there yet.
- **A phone with several paired computers:** one account for the phone, not one per computer.

## 9. Deliberately absent

| Not done | Why |
|---|---|
| Asking to sign in on first start | Alex, 2026-12-22: "You still can use without sign in" |
| Sync of conversations or settings | They stay on the computer; the account holds only who and which phones |
| Pairing through the account | The code stays the only way to open a computer, so a stolen Google account opens nothing |
| A screen in GeckIt listing users | The Firebase console already lists them to Alex: Authentication for email and dates, Firestore for last use and version |
| Tying the account to usage counting | Counting is promised to be anonymous and has its own consent |

## 10. Forks

### What collaboration means in the first version

Before accounts nothing recorded which person wrote a message or moved a task, and every paired device has full access.

| Option | Verdict |
|---|---|
| Names: whose device it is, who wrote each message, who started and moved a task | Yes, approved 2026-12-22 |
| Roles, limits on who sees what, assigning tasks to people | Later |

**Why:** names are what every later step needs. The offer's wording is true only when names ship with the sign-in.

### Signing in on the phone

| Option | Verdict |
|---|---|
| Marking a phone as yours from the computer | No, reversed 2026-12-22 |
| Signing in on the phone itself | Yes. Alex: "We need the same for mobile app" |

**Why:** a colleague who has only a phone can be named no other way, and with it the computer has nothing to ask. Its price is a second provider: Apple's rule 4.8 asks for one beside Google on iPhone. Alex asked for Google (2026-12-22), so Sign in with Apple is not built, and it is needed before an iPhone release with accounts. It is then offered on the computer too, or a person who used it on the phone could not open the same account there.

### Where the account lives

| Option | Verdict |
|---|---|
| A block in Settings, Devices | No, reversed 2026-12-22: Alex asked for the usual place |
| Instead of the Settings button, with Settings inside its menu | No |
| Its own button in the corner, under Settings | Yes |

**Why:** the bottom corner of a sidebar is where desktop apps put the person. Replacing Settings would cost everyone, signed in or not, an extra press to reach it.

### Where a push is held back

| Option | Verdict |
|---|---|
| In the computer that sends it | No |
| In the `push` function | Yes |

**Why:** the sending computer knows only about itself, so a server cannot tell that its person is at a laptop. The function sees every push. For a phone nobody is signed in on, the sending computer decides, by whether it is in use itself (`service/remote/access.ts`).

### How the sign-in gets from the browser to GeckIt

| Option | Verdict |
|---|---|
| Google's login inside a GeckIt window | No, Google refuses embedded browsers |
| A page in the default browser, its answer carried by a relay and checked with a code | No, reversed while building 2026-12-22 |
| A page in the default browser, its answer sealed to a one-time key and handed straight to GeckIt on the same device | Yes |

**Why:** the answer never leaves the device, so there is no code to compare and no relay to run. The seal is the one secret links use (`shared/secret-seal.ts`).

### Someone who is not signed in

| Option | Verdict |
|---|---|
| Nothing, or "User" | No |
| An ID made from the IP address | No: a phone changing networks would become another person, and an office behind one address would become one |
| An ID of the device, with its IP address recorded beside it | Yes. Alex: "it should give ID and this ID should be mapped to IP address" |

### Whether other people see the picture

| Option | Verdict |
|---|---|
| Only on its own device, an initial for the others | No, reversed 2026-12-22 |
| Sent to the computers the device connects to | Yes. Alex: "I want to see avatar" |

### Your own name on a card

| Option | Verdict |
|---|---|
| A card never shows your own name | No, reversed 2026-12-22 |
| A card always says who created it | No, reversed again the same day. Alex: "do we need to show created by on the card?" |
| Only the task's details say who created it, your own name included | Yes: `task-card.md` |

**Why:** a card without a name could mean "yours" or "nobody was signed in", and only one of these is worth knowing.

### Your own name on a message

| Option | Verdict |
|---|---|
| Only other people's messages say who sent them | No, reversed 2026-12-23: Alex looked for the avatar on his own message |
| Every message with a known sender says who sent it | Yes |

### "Needs you" on your devices

| Option | Verdict |
|---|---|
| Each device has its own unread answers | Still so where nobody is signed in, and between different people |
| An answer read on one device is read on every device of the same account | Yes, 2026-12-22. Alex: "now we have accounts. So, we can sync Needs you between devices for the same account" |

**What it covers:** only a finished answer that was not read ("Waiting for you"). A question, an error, a plan limit and Blocked were already the same everywhere, since they are the task's own state. An answer finished after the read is unread again. What was read with no connection is sent once there is one.

**Where it is kept:** on the computer that has the task, by user ID, and never on our server. So it holds between devices connected to that computer, not between two computers' own boards, which have different tasks.

## 11. Against the request

| Asked | Where |
|---|---|
| Accounts in Firebase with Google sign-in | 2, 4 |
| Map devices by user | 1, each device signs in for itself |
| Suppress duplicate notifications | 4, the push table |
| Show who is using the app | 9, the Firebase console |
| Works without signing in | 1, 9 |

**Not in the request, and needed before release:** `PRIVACY.md` said "GeckIt has no account and no server that keeps your data". It now opens with:

> GeckIt works without an account, and your conversations stay on your computer. If you choose to sign in with Google, GeckIt keeps your name, email, which devices you signed in on, when each of your computers was last in use, and the app version, in Google's Firebase. Delete account, in the account card, removes them.
