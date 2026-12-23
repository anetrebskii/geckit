---
type: spec
status: built in the working tree
created: 2026-12-22
---

# UX: the task card

What a card on the board and a row on the phone say, and where. Alex asked for it on 2026-12-22: "review card design and do the best one".

## 1. What was wrong

- The number and the time stood on the title's line, which left the title about half of the card, cut after two or three words.
- The project, work links, tags, assignee and creator shared one wrapping line, so "Sam by Sam" did not say who answers for the task.
- The state, which a person looks at the board for, came after all of that in the smallest text.
- An asking card had a mark on its left edge, the same mark that says where a dragged card will land among tiles.

## 2. Places

Each question has one place, the same on every card.

| Place | Question | What is there |
|---|---|---|
| Top line | Where is it, when, and whose? | Star, number, project with its host or folder; at the right the time of the last change and the assignee's picture |
| Title | What is it? | The whole width, two lines at most |
| Under the title | How does it stand? | The state in its colour, then what was last said, as one sentence of two lines at most |
| Only when there is something | What else runs, what holds it? | In the background and queued, started by, blocked by, checklist or goal, started tasks |
| Bottom left, only when there is something | What marks it? | Tags |
| Bottom right | What does the work? | The assistant's mark, then the employee's picture |

The person who answers for a task is always at the top right and the employee who does the work at the bottom right, so two pictures are never confused.

## 2a. The phone

Alex asked for the phone's card the same day: "review and make the cool card for mobile app". It was a row of one inset list; now each task, and each quick chat, is a card of its own with the same places as on the board.

| What changed | Why |
|---|---|
| Rows of a list became cards 10 px apart | A card can be tinted, outlined and dragged whole, and one is told from the next without a hairline |
| The dot's column is gone; the dot stands before the state's words | It took 20 px from every line, and a colour alone does not say "Stopped by an error" to everyone |
| The state is said in the board's words: "Waiting for you", "Working", "Stopped by an error" | One wording on both. This replaces the decision in `phone-design.md` to leave "Waiting for you" unsaid |
| An asking card is tinted, and says what is asked, then the command, then No and Allow once | The answer is given where the question is read |
| The checklist's current step has its own line, in place of "1/2" among the tags | The number did not say what is being done |
| A swipe, a long press and dragging work as before | |

## 3. Rules

| Rule | Why |
|---|---|
| Nothing to say at the bottom left: the assistant's mark shares the last line | Most cards have no tags, and would carry an empty line |
| The state says "Working" and "Waiting on 2 helpers", without the assistant's name (2026-12-23, Alex: it "duplicates icon on the right bottom") | The mark at the bottom right says which assistant |
| Issue and pull request numbers and the count of links are not on the card (2026-12-23, Alex: they make "no sense") | "#4982" and "2" do not say what they are about. The conversation's header keeps the numbers; "Links..." in the card's menu lists every link, and the phone's details do |
| Who created a task and who moved it are not on the card (2026-12-22, Alex: "do we need to show created by on the card?") | They matter once, when someone wonders where a task came from; the details say "Created by" and, where it was someone else, "Last moved by", each with a picture. The card says who answers for it |
| The Manager thread a task reports to is not on the card (2026-12-23, Alex: "from manager" makes "no sense") | Nothing on the board is done with it; the details say "Reports to" |
| Pictures carry no name; hovering, a screen reader and the details do | The name took the room the title needed |
| "Working" is not said twice | The state already says it |
| An asking card is tinted whole, with no edge mark; its quiet text is one step darker | The edge belongs to dragging, and faint text is hard to read on the tint |
