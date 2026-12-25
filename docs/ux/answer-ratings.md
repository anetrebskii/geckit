---
type: spec
status: approved 2026-12-25, built, not released
created: 2026-12-25
---

# UX: rate an answer

Spec: `specs/047-answer-ratings/spec.md`.

## 1. Why

We want to know which models, skills and instructions give good answers. Only the people reading the answers can say if one was good. A rating means something only with how the answer was made, so GeckIt saves that with every final answer. People should know this is measured, so the window says so.

### Path to the result

- **Entry and result:** the row under a final answer, next to Copy. One press and it is saved.
- **Ready when:** a person presses 👍 and sees it stay pressed after reopening the conversation.
- **Decisions, in order:** good or bad, then why (only for bad, optional).
- **Shape:** two small buttons in the existing row. No new page.
- **Coming back:** press again to take it back.

## 2. What is added

| Surface | What appears | When |
|---|---|---|
| Row under a final answer (time, Copy), desktop and phone | 👍 and 👎 icon buttons after Copy | On hover like Copy. Always while rated, or while anyone else rated it |
| Next to a thumb | The count of everyone's ratings of that kind, for example `2` | Someone other than the person looking rated it that way |
| Under the row | The note that answers are measured, with Got it | The first rating on this device |
| Under the row | The 👎 menu: what was wrong | 👎 is pressed |

Progress updates, the person's own messages, steps and read-only views get no thumbs.

## 3. States

| State | What the person sees | What to do |
|---|---|---|
| Not rated | Thumbs on hover, outlined | Press one |
| Rated 👍 or 👎 | That thumb filled with the accent colour and always shown | Press it again to take it back, press the other to switch |
| Others rated | Count beside their thumb, always shown. Tooltip lists their names | Rate too, or not |
| First rating on this device | Note: "GeckIt measures answers. Your rating is saved on this computer with the model, versions and skills that wrote the answer." and Got it | Got it, or anything else closes it. It is not shown again |
| 👎 menu | "What was wrong?", chips: Wrong, Incomplete, Ignored instructions, Too long, Unsafe action, and the measured note under them | A chip saves the reason and closes. Esc or a click outside keeps 👎 with no reason |
| Saving failed | The thumb goes back to how it was, and "Couldn't save" follows the thumbs | Press again |

## 4. Wording

- 👍 tooltip: "Good answer. Saved with the model, versions and skills used, to measure answers."
- 👎 tooltip: "Bad answer. Saved with the model, versions and skills used, to measure answers."
- Pressed thumb tooltip: "Your rating. Press to take it back."
- Count tooltip: "Rated by Dana, Sam".

## 5. Keyboard and accessibility

The thumbs are buttons with `aria-pressed`. Labels are "Good answer" and "Bad answer". The 👎 menu takes focus on its first chip, arrow keys and Tab move, Esc closes. On the phone the thumbs are always shown, since there is no hover.
