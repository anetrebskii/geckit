---
type: spec
status: approved 2026-12-23, built, not released
created: 2026-12-22
---

# UX: who is here

The clickable prototype is `docs/design/presence.html`.

## 1. Why

Several people can work in one GeckIt, each from their own phone or computer. A task's details say who created it and who moved it, but only afterwards. Nobody can see that Dana is in the same task right now, so two people can write to one assistant at once and get in each other's way. Google Docs solves this with faces at the top and a mark where each person is.

### Path to the result

- **Entry and result:** nothing to open or turn on. When someone else has this computer's GeckIt open, their face appears in the window, and on the card or menu item they are in.
- **Ready when:** two people signed in on two devices open the same computer, and each sees the other's face move from card to card.
- **Decisions, in order:** none.
- **Shape:** faces on what is already drawn, not a new page.
- **Coming back:** a person leaves by closing GeckIt, and their face goes.

## 2. What is added

| Surface | What appears | When |
|---|---|---|
| Top of the Chat window, before New task; phone's Tasks title bar | A row of faces, each the person's picture or initial | Someone else is here |
| Card of the faces (new), a sheet on the phone | Name, email, device and where they are; a press goes there | The faces are pressed |
| Board card | The face of each person who has that task open, ringed in their colour and set on the card's top left edge; the card outlined in the colour of whoever opened it last. The assignee stays inside the card with no ring (`task-card.md`) | They are in it |
| Phone card | The same faces on its top left edge and the same outline as on the board; the phone's rows are cards without a status dot since `task-card.md` | They are in it |
| Sidebar item, item in the phone's menu | The face of each person on that page | They are on it |
| Open task, beside its title | The faces of the others who have it open | They are in it |

## 3. States

| State | When | What the person sees | What to do |
|---|---|---|---|
| Alone | Nobody else is connected | Nothing new | Nothing |
| Here | Someone else has GeckIt in front | Their face, where they are | Press it to go there |
| Away | Their GeckIt is open but in the background, or unused | The face faded, "Away", and no mark on cards | Nothing |
| In the same task | You both have one task open | Their face beside the title | Agree who writes |

## 4. Transitions

```mermaid
stateDiagram-v2
  direction LR
  classDef quiet fill:#e5e7eb,stroke:#9ca3af,color:#111827
  classDef done fill:#dcfce7,stroke:#16a34a,color:#111827
  state "Not connected" as gone
  state "Here" as here
  state "Away" as away
  [*] --> gone
  gone --> here: opened GeckIt
  here --> here: opened another card or page
  here --> away: put it in the background
  away --> here: came back
  here --> gone: closed or lost the link
  away --> gone: closed or lost the link
  class gone,away quiet
  class here done
```

| From | Event | To | What the others see |
|---|---|---|---|
| Not connected | Opened this computer in GeckIt | Here | The face appears |
| Here | Opened another card or page | Here | The face moves there |
| Here | Put GeckIt in the background or locked the device; or no input for 5 minutes, by itself | Away | The face fades and leaves the card |
| Away | Came back | Here | The face returns |
| Here or Away | Closed GeckIt | Not connected | The face goes |
| Here or Away | Lost the link, by itself | Not connected | The face goes after 10 seconds, unless they are back |
| Here | Signed out | Here | The name becomes the device's name and ID |

## 5. What stays silent

| State | Why it is not shown |
|---|---|
| Your own other devices | You know where you are; an own phone is not a colleague |
| Someone arriving or leaving | A notice for each would interrupt more than it helps |
| What someone types, or that they are typing | Not needed to know who is where, and it is their draft |
| Quick chats | The page is shown, never which chat: they are personal questions |
| A name in Settings and Secrets | The page is shown, never which section or secret |

## 6. Thresholds

| Number | Value | Why |
|---|---|---|
| Away after | 5 minutes without input | Reading a long answer takes minutes; time tracking already uses 5 |
| Gone after a lost link | 10 seconds | A phone changing networks is back sooner, and the face would blink |
| Faces in a row | 3, then "+2" | A fourth does not fit a card |

## 7. Wording

| Where | Text |
|---|---|
| Hover over a face | "Dana Whitfield, in T-140 Fix login" |
| On a page | "Dana Whitfield, in Scheduled" |
| Away | "Dana Whitfield, away" |
| Not signed in | "iPhone 3F2A9C, not signed in" |
| Beside an open task's title, on hover | "Dana Whitfield has this task open" |
| Card of the faces | "Here now" |
| Signed in, in the account card | "People connected to the same computer see your name and which task or page you have open." |

## 8. Edge cases

- **Not signed in:** the device's name and ID stand in for the person, as in a task's details (`accounts.md`), so nobody is here unseen. The IP address it maps to is in Settings, Devices, and not on the face.
- **One person, two devices:** one face, at the device used last.
- **The computer itself:** whoever is at it is a person here as well, while its Chat window is in front.
- **An older GeckIt on either side:** shows nothing, and nothing breaks.
- **A host's restart:** faces return as devices reconnect; nothing about where someone was is written to disk.
- **A device limited to some projects:** neither sees faces nor is told of tasks.

## 9. Deliberately absent

| Not done | Why |
|---|---|
| Live pointers, as in Google Docs | A board is not a shared canvas; the card says enough, and pointers would cross the link many times a second |
| Locking a task someone is in | Messages already queue; a lock left by a closed laptop would block the others |
| A history of who was where | It would be watching people, not working with them |

## 10. Forks

### Whether a person can hide

| Option | Verdict |
|---|---|
| A switch "Show where I am" | No, for the first version |
| Everyone connected is seen by the others | Yes, recommended |

**Why:** everyone paired already has full control of the computer, so being seen takes nothing from anyone, and an unseen person with full control is worse. The account card says it plainly. If people outside one team ever share a computer, this must be decided again.

### People who are not signed in

| Option | Verdict |
|---|---|
| Not shown | No |
| Shown by the device's name and ID | Yes, decided by Alex 2026-12-22 |

**Why:** "who is connected" with someone missing is a wrong answer.

## 11. Against the request

| Asked | Where |
|---|---|
| See who is connected, as in Google Docs | 2, the faces |
| See which menu or card they are in | 2, cards and sidebar items |
| Who created each card | Built, `accounts.md` |
| The person in the events | Built, `accounts.md` |

**Not in the request, for Alex to decide:** whether a person can hide, in 10.
