# Rate answers and measure them

**Feature** 047-answer-ratings · **Created** 2026-12-25 · **Status** Approved by Alex 2026-12-25

People mark an assistant's final answer good or bad. GeckIt saves every final answer with how it was made (model, versions, skills, cost), and saves each rating against it. That way we can measure later which models, skills and instructions give good answers. The window says plainly that answers are measured. A bundled skill tells the assistant what is stored, so a person can ask the assistant about it.

## User Scenarios & Testing

### User Story 1 - Mark an answer (P1)

A person presses 👍 or 👎 under a final answer. Pressing the same thumb again takes the rating back. Pressing the other thumb switches it.

**Independent test**

1. Hover a final answer. 👍 and 👎 appear next to Copy. Progress updates have no thumbs.
2. Press 👍. It stays pressed and visible without hover. Reopen the conversation and it is still pressed.
3. Press 👍 again. The rating is gone.
4. Press 👎. A menu asks what was wrong: Wrong, Incomplete, Ignored instructions, Too long, Unsafe action. Choosing one saves it. Esc or a click outside keeps 👎 with no reason.

### User Story 2 - Know that it is measured (P1)

**Independent test**

1. The first time someone rates on a device, a note says: "GeckIt measures answers. Your rating is saved on this computer with the model, versions and skills that wrote the answer." with Got it. It does not come back on that device.
2. Both thumbs' tooltips say the same in one line.
3. The 👎 menu ends with the same note.

### User Story 3 - Several people rate (P2)

**Independent test**

1. Two people signed in on two devices rate the same answer. Each sees their own thumb pressed and a count on the thumb when anyone else rated it ("👍 2"). The tooltip lists the others by name.
2. Each person keeps one rating per answer. Someone with no account signed in counts as their device.

### User Story 4 - Ask the assistant about ratings (P1)

**Independent test**

1. Ask "which skills get bad answers?" in a GeckIt conversation. The assistant loads `read-answer-ratings`, runs `geckit ratings` and answers from the output.
2. Ask "what do you store when I press 👍?". The assistant lists the fields from the skill.

## Requirements

- **FR-001** When a final answer finishes, GeckIt appends one answer record to `<data>/ratings.jsonl`. Every final answer gets one, rated or not, so ratings have a denominator.
- **FR-002** The answer record keeps what was true when the answer was written: time, conversation, answer id, project root, host (when it ran on one), provider, model, reasoning effort, mode, the tool's version (when known), GeckIt version and update channel, skills with their versions (from skill tracking), employee, whether it is Manager, who asked (`Actor`), how long the turn took, how many tool calls and cards it had, what the turn cost, and context used and its window.
- **FR-003** A rating keeps the answer, 👍 or 👎, the reason for a 👎, who rated (`Actor`: device and account), their role (asker, assignee or other) and when. One rating per account, or per device where nobody is signed in. Every change is appended to the log as well (a rating taken back too), so deleting a conversation leaves the metrics in place.
- **FR-004** The conversation's note keeps the current ratings so every client draws them. Names are looked up on the way out (`core/identities.ts`) and never stored.
- **FR-005** Nothing leaves the computer. The log holds no answer text and no prompt.
- **FR-006** `geckit ratings [--since <YYYY-MM-DD|Nd>] [--json] [--rated]` reads the log on this computer. Without `--json` it prints totals and 👍/👎 per model and per skill. With `--json` it prints one joined line per answer.
- **FR-007** A bundled skill `read-answer-ratings` describes what is stored and how to read it.
- **FR-008** Desktop and phones paired as full devices can rate. Read-only views cannot.

## Out of scope

- Signals with no click (task reached Done, the question asked again). The record has the conversation and time to join them later.
- Sending ratings to analytics, and a dashboard.
- Hashing the instructions GeckIt gives the assistant (guide, profile). Skill versions cover bundled skills. This is the next field to add.
