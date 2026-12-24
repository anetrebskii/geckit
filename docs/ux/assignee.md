---
type: spec
status: built in the working tree
created: 2026-12-22
---

# UX: who a task is for

A task can be assigned to a person. It is a different thing from its employee: the employee is the assistant's role that does the work, the assignee is the person who answers for it.

## 1. What is added

| Surface | What appears | When |
|---|---|---|
| Task details, Properties; the phone's Conversation sheet | "Assignee" with the person's picture and name, or an empty circle and "No assignee"; a press opens the list, each person with their picture. "Created by" has the creator's picture too, as in Linear, or a device's icon where nobody was signed in | Any task, not a Manager conversation or a quick chat |
| Board card and phone row | The person's picture, or initial without one, in the top right corner beside the time; full name and email on hover (`task-card.md`) | The task has an assignee |
| Card's menu, Assignee | The same list, for every picked card at once | Someone can be assigned |
| Settings, People, on the computer and the phone | Everyone who can be assigned, with email and when they last connected, and Remove | Always |

On the phone the employee's row is called Employee, as on the computer. It used to say Assignee.

## 2. Who can be assigned

- Someone signed in with Google who has connected to this computer, or signed in at it. The latest to connect is first, and you are marked "(you)".
- Never a device nobody is signed in on ("iPhone 3F2A9C"), and never an employee. The computer refuses them, not only the list.
- The list belongs to the computer, so everyone connected to it chooses from the same people.

## 3. Transitions

| From | Event | To | What is seen |
|---|---|---|---|
| Not in the list | Connected while signed in | In the list | First in the list |
| In the list | Removed in Settings, People | Not in the list | Tasks they already have keep their name; their picture is deleted |
| Not in the list, removed | Connected again while signed in | In the list | First in the list |
| No assignee | A person chosen | Assigned | Their picture on the card |
| Assigned | "No one" chosen | No assignee | The picture goes from the card |

## 4. What stays silent

- Nobody is told that a task was given to them, and the task's history does not record it.
- Assigning does not start, stop or move a task.

## 5. Wording

| Where | Text |
|---|---|
| Empty list | "People appear here once they sign in to GeckIt and connect to this computer." |
| Settings, People | "People you can assign tasks to: everyone signed in who has connected to this computer." |
| Under the list | "Removing someone keeps the tasks they have and their access. To take away access, remove their device in Devices." |
| Could not assign | "Could not change assignee. Try again." |

## 6. Edge cases

- **A task keeps the person's user ID**, and their name, email and picture are looked up when it is shown (`accounts.md`), so a changed name shows on every task.
- **Who the person is, is what their device says.** It names people inside a team and proves nothing, as in `accounts.md`.
- **A planned task sent:** keeps its assignee. `/clear` starts a new conversation without one.
- **More than 100 people:** the ones who connected longest ago leave the list.
- **An older GeckIt on the computer:** the list is empty.

## 7. Forks

| Question | Verdict |
|---|---|
| Drop people by themselves after some days | No. Alex asked to clean them up in Settings, and someone on holiday would vanish |
| Removing someone also clears their tasks | No: who a task was for would be lost with no way back |
| Removing someone also removes their devices | No: tidying a list must not take away access |
