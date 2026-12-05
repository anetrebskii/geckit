---
title: "Your AI agent says it's done. A checklist decides."
description: "GeckIt checklists turn a task into results in order. Claude Code or Codex works on one item at a time, and the task stops where you want to approve. How it looks, how to use it and why we built it this way."
published: "2026-11-24"
dateLabel: "November 24, 2026"
revision: v1
---

An AI agent finishes a task and says "Done". Sometimes it is. Sometimes the tests were never run, the draft was never shown to anyone, or step four was skipped because steps one to three looked good enough.

Claude Code and Codex both have goals now: you write what "done" means, and the agent keeps working until it holds. That helps, but a goal is one condition, and the agent side decides when it's met. GeckIt checklists add the two things a goal doesn't have: an order, and a stop where a person has to say yes.

This article was written under one. Four items: research with evidence, a plan, Alex's approval of the draft, and the live page. The article you're reading passed item three before item four started.

<figure><img src="/blog/checklists/approve.webp" width="1312" height="816" alt="The GeckIt gecko holds a clipboard with ticked items while a person approves a draft on his phone" loading="lazy" decoding="async" /></figure>

## What a checklist is

A checklist is a list of results a task must reach, in order. Each item has a title, an optional description and a check:

<table tabindex="0" aria-label="Checklist check types">
<thead><tr><th scope="col">Check</th><th scope="col">What decides the item holds</th></tr></thead>
<tbody>
<tr><td>None</td><td>The assistant says it holds. The panel marks it "Not checked".</td></tr>
<tr><td>Command</td><td>The goal names a command, for example <code>npm test</code>, and the item holds when it exits with 0.</td></tr>
<tr><td>Review</td><td>The evidence has to be shown in the conversation, so the goal check can read it.</td></tr>
<tr><td>Person</td><td>You. The task waits for Approve.</td></tr>
</tbody>
</table>

A one-item checklist with no check is exactly what a goal used to be. That's on purpose: GeckIt replaced its Goal field with Checklist, so there is one place for "what done means", and the simple case stays one line.

## How it looks

In a conversation, the checklist sits in a panel on the right. Ticked items get a green check, the current one is highlighted, and an item for a person has its own Approve button. The composer shows the same progress, so you don't need the panel open: "2/4 · Approve: Drafts approved".

<figure><a href="/blog/checklists/checklist.webp"><img src="/blog/checklists/checklist.webp" width="2696" height="1736" alt="A GeckIt task with its checklist open: two items passed, Drafts approved waiting for Approve, and Approved emails sent next" loading="lazy" decoding="async" /></a><figcaption>Two items passed, the third waits for a person, the fourth hasn't started.</figcaption></figure>

On the board, a card shows how many items are ticked. When the current item waits for you, the card moves to Needs you and says "Waiting for your approval". On the phone the checklist is a sheet, and the row turns into "Approve".

<figure><a href="/blog/checklists/phone.png"><img src="/blog/checklists/phone.png" width="1320" height="2868" alt="The checklist sheet in the GeckIt iPhone app" loading="lazy" decoding="async" /></a></figure>

## How to use it

1. **Start a task.** In New task, the Checklist field is where Goal used to be. Type one item, add more, or press Use a checklist to pick a saved one.
2. **Save the ones you repeat.** Workspace > Checklists keeps them, either for one folder or shared across all of them. A folder can have a default, so every new task there starts with it.
3. **Edit while it runs.** Add, remove or reorder items in the panel. Changes save as you make them. A task gets its own copy of a saved checklist, so editing the saved one never changes tasks already running.
4. **Approve where you are.** On the desktop, on the phone, from a notification, or from Slack, Telegram or Discord when Manager runs the task. If it's not right yet, don't press Approve: write what to change, and it goes to the assistant as your next message.
5. **Give it to a schedule.** A shortcut or a repeating job keeps its own checklist, so a weekday issue review works through the same steps each morning.

Agents can do all of this too. `geckit checklists` lists and edits saved checklists, `--checklist` or `--items` starts a task with one, and Manager reads each task's progress. Manager can edit a running task's items, but it never approves a person's item for you.

## Write results, not steps

Both vendors give the same advice about goals, and it applies to every item. Claude Code's docs ask for "one measurable end state", "a stated check" and "constraints that matter". The Codex cookbook says a goal should be "narrow enough to audit but broad enough to let Codex choose the next action".

So "Tests pass" is a good item. "Write the tests" is a step, and nobody can check when a step is finished. Put how to prove it in the description: "`npm test` exits with 0, and no existing test was changed".

## How it works

GeckIt sets one item at a time as the assistant's goal. When the goal is met, GeckIt ticks the item and, a few seconds after the conversation goes quiet, sets the next one.

We started differently. The first version sent the whole checklist as one goal: "all five items hold, in this order". It fit in Claude's 4,000-character limit, but it had three problems:

- **Nothing held the order.** Claude Code checks a goal with a separate small model that reads only the conversation, and Codex judges its own goal from the evidence. Both look at whether the end state is reached, not in which order.
- **GeckIt couldn't see progress.** One goal gives one "met" for the whole list. To show "3/7" on a card, GeckIt would have to parse what the assistant printed.
- **A person's item couldn't block anything.** The assistant would just keep going.

One goal per item fixes all three. Each "met" is one ticked item, so the count comes from the goal itself. And between two goals GeckIt can stop.

A person's item was the hard one. Our first try set it as a goal too, and the assistant looped "Still waiting for your approval": a goal that only a person can meet is never met from inside the conversation. Now a person's item is sent as an ordinary message: work on it until it's ready, stop, say what's ready, and don't ask for approval, because GeckIt asks. When you approve, the next item starts. When you write instead, the assistant gets your words and keeps working on the same item.

Some items aren't steps but rules, like "lint is clean". Checking them once in the middle lets a later step break them. Mark such an item "Recheck after the last item", and after the last item the assistant confirms it still holds.

## What it doesn't do

- **GeckIt doesn't run your commands itself.** A Command check puts the command into the goal, and the assistant's goal check decides. A wrong verdict is still possible, for example a test run from before the last edit. Short single-item goals make that less likely, not impossible.
- **No branches.** Items go top to bottom. A list that runs past ten items usually mixes steps with results.
- **One checklist per task.** Order across two lists is undefined, so merge them.

## Try it

Checklists are in the current GeckIt release for macOS, Windows and Linux, and in the iPhone app. Open New task, type two results in Checklist, and make the last one a Person item. [Get GeckIt](/get-started/)
